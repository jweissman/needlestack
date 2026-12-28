// NS-360: an effects vocabulary for support tasks, declared beside the command; grants cover effects minimally;
// init proposes only what the text proves; explain and receipts carry them.
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { catalog, effectsUncovered } from "./capabilities.ts";
import { execute } from "./execute.ts";
import type { RunContext } from "./run-context.ts";
import { classifyEffects, discover, propose } from "./init.ts";
import { lint } from "./lint.ts";
import { serveMcp } from "./mcp.ts";

async function withRepo(haystack: string, body: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "hs-effects-"));
  try {
    await Bun.write(join(root, ".haystack"), haystack);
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

const CONFIG = `[support.look]
command = "echo look"
permissions = ["repository:read"]
effects = ["repo:read"]

[support.sneaky]
command = "echo sneaky"
permissions = ["repository:read"]
effects = ["repo:read", "remote:write"]

[support.plain]
command = "echo plain"
permissions = ["repository:read"]

[support.typo]
command = "echo typo"
permissions = ["repository:read"]
effects = ["repo:read", "remote-write"]
`;

test("the grant mapping is minimal: repository:read covers only repo:read, and nothing covers remote writes", () => {
  expect(effectsUncovered(["repo:read"], ["repository:read"])).toEqual([]);
  expect(effectsUncovered(["repo:read", "worktree:write"], ["repository:read"])).toEqual(["worktree:write"]);
  expect(effectsUncovered(["remote:write", "external:write", "delegate"], ["repository:write", "network:github"])).toEqual(["remote:write", "external:write", "delegate"]);
  expect(effectsUncovered(undefined, [])).toEqual([]);
});

test("a read grant refuses a task whose effects exceed it, runs one that fits, and keeps effect-less tasks as they were", async () => {
  await withRepo(CONFIG, async (root) => {
    const config = await readHaystackConfig(root);
    const ctx: RunContext = { fresh: true, root, config, runner: "test", revision: "test" };
    const refused = await rpc(ctx, "repo:sneaky");
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain("remote:write");
    expect((await rpc(ctx, "repo:look")).isError).toBeUndefined();
    expect((await rpc(ctx, "repo:plain")).isError).toBeUndefined(); // permissions keep their meaning
  });
});

test("receipts record the declared effects and the definition digest; explain data says where they came from", async () => {
  await withRepo(CONFIG, async (root) => {
    const config = await readHaystackConfig(root);
    const ctx: RunContext = { fresh: true, root, config, runner: "test", revision: "test" };
    const cap = catalog(config).find((c) => c.name === "repo:sneaky")!;
    expect(cap.effects).toEqual(["repo:read", "remote:write"]);
    expect(cap.effects_basis!.kind).toBe("authored");
    const receipt = await execute(ctx, { run: "r1", capability: "repo:sneaky" }, () => {});
    expect(receipt.capability.effects).toEqual(["repo:read", "remote:write"]);
    expect(receipt.capability.definition).toBe(cap.version);
    const plain = await execute(ctx, { run: "r2", capability: "repo:plain" }, () => {});
    expect(plain.capability.effects).toBeUndefined();
    expect(catalog(config).find((c) => c.name === "repo:plain")!.effects_basis!.kind).toBe("undeclared");
    // Effects are part of the definition: changing them changes the digest.
    const changed = catalog({ support: { sneaky: { ...config.support!.sneaky!, effects: ["repo:read"] } } } as never)[0]!;
    expect(changed.version).not.toBe(cap.version);
  });
});

test("lint: an unknown effect is an error; effects beyond the declared permissions are a warning", async () => {
  await withRepo(CONFIG, async (root) => {
    const r = await lint(root, await readHaystackConfig(root));
    expect(r.errors.filter((e) => e.rule === "support-effects").map((e) => e.message)).toEqual([expect.stringContaining("remote-write")]);
    expect(r.warnings.filter((w) => w.rule === "support-effects-exceed").map((w) => w.where)).toEqual([".haystack [support.sneaky]"]);
  });
});

test("init proposes effects only where the text proves them, else leaves them absent", async () => {
  expect(classifyEffects("finish", "git push origin HEAD")!.effects).toEqual(["repo:read", "history:write", "remote:write"]);
  expect(classifyEffects("clean", "rm -rf dist")!.effects).toEqual(["repo:read", "worktree:write"]);
  expect(classifyEffects("log", "echo x > out.txt")!.effects).toEqual(["repo:read", "worktree:write"]);
  expect(classifyEffects("refresh", "git fetch origin && git rebase origin/main")!.effects).toEqual(["repo:read", "worktree:write", "history:write", "remote:read"]);
  expect(classifyEffects("test", "bun test")!.effects).toEqual(["repo:read"]);
  expect(classifyEffects("inspect", "git status")!.effects).toEqual(["repo:read"]);
  for (const [n, b] of [["red", "gh run list"], ["x", "curl x"], ["x", "git frob"], ["x", "bun test $(cat l)"], ["x", "do-something"], ["x", "npm install"]] as const) expect(classifyEffects(n, b)).toBeUndefined();
  expect(classifyEffects("land", undefined)).toBeUndefined();
  // Proposed into .haystack beside the command, with the reason; the proposal reads back as inferred.
  await withRepo(`# empty\n`, async (root) => {
    await Bun.write(join(root, "package.json"), JSON.stringify({ scripts: { test: "bun test", clean: "rm -rf dist" } }));
    await Bun.write(join(root, ".haystack"), propose(await discover(root), true));
    const support = (await readHaystackConfig(root)).support!;
    expect(support.test!.effects).toEqual(["repo:read"]);
    expect(support.clean!.effects).toEqual(["repo:read", "worktree:write"]);
    expect(support.clean!.permissions).toEqual(["unknown"]); // permissions are unchanged by effects
    expect(catalog({ support } as never).find((c) => c.name === "repo:clean")!.effects_basis!.kind).toBe("inferred");
  });
});
