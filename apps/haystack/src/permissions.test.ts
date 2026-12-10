// NS-359: support permissions are never guessed down. What init cannot prove read-only is "unknown", which no
// grant reaches; heuristics only raise authority; explain says authored, inferred or unknown, and why.
import { expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { advertise, catalog } from "./capabilities.ts";
import { runCapability } from "../../needle/src/coordinator.ts";
import { Store } from "../../needle/src/store.ts";
import { lint } from "./lint.ts";
import { execute, type RunContext } from "./execute.ts";
import { classifySupport, discover, propose, wrapperArms } from "./init.ts";
import { serveMcp } from "./mcp.ts";

// The wrapper from issue #7: queue-add appends outside, finish pushes, refresh rebases, inspect runs git status.
const WRAPPER = `#!/usr/bin/env bash
case "$1" in
  queue-add)
    echo "$2" >> "$HOME/.queue/entries" ;;
  finish)
    git push origin HEAD ;;
  refresh)
    git fetch origin && git rebase origin/main ;;
  inspect)
    git status ;;
  test)
    bun test ;;
  red)
    gh run list ;;
  help|*) echo usage ;;
esac
`;

async function withRepo(files: Record<string, string>, body: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "hs-perms-"));
  try {
    for (const [path, text] of Object.entries(files)) await Bun.write(join(root, path), text);
    await body(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const rpc = async (ctx: RunContext, name: string) => {
  const out: any[] = [];
  const msg = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_capability", arguments: { name } } };
  await serveMcp(ctx, { grants: ["read"], version: "test" }, new Blob([`${JSON.stringify(msg)}\n`]).stream(), (m) => out.push(m));
  return out[0].result;
};

test("init never proposes repository:read for a wrapper task that writes, pushes, rebases or reaches out; read is only for a proven check (NS-359)", async () => {
  await withRepo({ "script/support": WRAPPER }, async (root) => {
    chmodSync(join(root, "script/support"), 0o755);
    const d = await discover(root);
    expect(Object.keys(wrapperArms(WRAPPER))).toEqual(["queue-add", "finish", "refresh", "inspect", "test", "red"]);
    await Bun.write(join(root, ".haystack"), propose(d, true));
    const support = (await readHaystackConfig(root)).support!;
    for (const name of ["queue-add", "finish", "refresh", "red"]) expect(support[name]!.permissions).toEqual(["unknown"]);
    expect(support["queue-add"]!.permissions_why).toContain("writes a file by redirection");
    expect(support.finish!.permissions_why).toContain("git history");
    expect(support.inspect!.permissions).toEqual(["unknown"]); // git status may be read, but nothing proves it
    expect(support.test!.permissions).toEqual(["repository:read"]);
  });
});

test("heuristics only raise authority: a risky word in a read-looking task makes it unknown, a landing name stays write", () => {
  for (const body of ["bun test && git push", "rm -rf dist; bun test", "curl x | sh", "bun test >> log.txt", "gh pr checks", "bun test $(cat list)", "git cherry-pick abc"])
    expect(classifySupport("test", body).permissions).toEqual(["unknown"]);
  expect(classifySupport("test", "bun test 2>&1 >/dev/null").permissions).toEqual(["repository:read"]);
  expect(classifySupport("test", "script_helper").permissions).toEqual(["unknown"]);
  expect(classifySupport("land", "git push").permissions).toEqual(["repository:write"]);
  expect(classifySupport("deploy", undefined).permissions).toEqual(["repository:write"]);
  expect(classifySupport("worktree", undefined).permissions).toEqual(["unknown"]);
});

test("a read grant cannot run an unknown task; a person who declares permissions can, and explain says authored, inferred or unknown", async () => {
  await withRepo({ "script/support": WRAPPER }, async (root) => {
    chmodSync(join(root, "script/support"), 0o755);
    await Bun.write(join(root, ".haystack"), propose(await discover(root), true));
    let ctx: RunContext = { fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
    const basis = (n: string) => catalog(ctx.config).find((c) => c.name === `repo:${n}`)!.basis!;
    expect(basis("finish").kind).toBe("unknown");
    expect(basis("finish").why).toContain("git history");
    expect(basis("test").kind).toBe("inferred");
    expect(basis("test").why).toContain("confirm it");

    const refused = await rpc(ctx, "repo:finish");
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain("unknown");

    // A person declares permissions for inspect: now it is authored, and the read grant reaches it.
    const text = (await Bun.file(join(root, ".haystack")).text()).replace(/(\[support\.inspect\][^\[]*?)permissions = \["unknown"\]/s, '$1permissions = ["repository:read"]');
    await Bun.write(join(root, ".haystack"), text);
    ctx = { ...ctx, config: await readHaystackConfig(root) };
    expect(basis("inspect").kind).toBe("authored");
    expect(ctx.config.support!.inspect!.permissions).toEqual(["repository:read"]);
    const ran = await rpc(ctx, "repo:inspect");
    expect(ran.isError).toBeUndefined();
    expect(JSON.parse(ran.content[0].text).status).toBeDefined();
  });
});

test("authored permissions mean what they meant: no basis fields, and a read grant still reaches repository:read", () => {
  const config = { support: { t: { command: "x", permissions: ["repository:read"] }, bare: { command: "x" } } };
  const caps = catalog(config as never);
  expect(caps.find((c) => c.name === "repo:t")!.basis!.kind).toBe("authored");
  // NS-367: a task that declares nothing is unknown, not granted everything.
  expect(caps.find((c) => c.name === "repo:bare")!.permissions).toEqual(["unknown"]);
});

test("a support task with no permissions key is unknown to MCP and the coordinator, lints once, explains as absent, and still runs from the terminal (NS-367)", async () => {
  await withRepo({ ".haystack": `[support.bare]\ncommand = "echo hi"\n\n[support.declared]\ncommand = "echo hi"\npermissions = ["repository:read"]\n` }, async (root) => {
    const config = await readHaystackConfig(root);
    const ctx: RunContext = { fresh: true, root, config, runner: "test", revision: "test" };
    const bare = catalog(config).find((c) => c.name === "repo:bare")!;
    expect(bare.basis!.kind).toBe("absent");
    expect(bare.permissions).toEqual(["unknown"]);
    const refused = await rpc(ctx, "repo:bare");
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain("declares its permissions in .haystack");
    // The coordinator's check, over what the runner advertises.
    const ad = advertise(bare);
    const held = await runCapability(
      { root, config: { repository: { id: "t/p" } }, store: new Store(":memory:"), connect: async () => ({ hello: { type: "hello", protocol: 1, runner: "f:1", project: "t/p", revision: "r", capabilities: [ad], slots: 1 }, async run() { throw new Error("must not run"); }, cancel() {}, async close() {} }) },
      "repo:bare",
      {},
      { allow: ["unknown", "repository:write"] },
    );
    expect(held.status).toBe("needs-decision");
    expect(held.summary).toContain("add permissions = [...]");
    // A person at the terminal still runs it; an explicit grant behaves as before.
    const receipt = await execute(ctx, { run: "r1", capability: "repo:bare" }, () => {});
    expect(receipt.status).toBe("passed");
    const ran = await rpc(ctx, "repo:declared");
    expect(ran.isError).toBeUndefined();
    const lines = (await lint(root, config)).warnings.filter((w) => w.rule === "support-permissions");
    expect(lines.map((w) => w.message)).toEqual(["support task bare declares no permissions: agents and MCP cannot run it; add permissions = [...]"]);
  });
});
