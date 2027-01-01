import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { execute } from "./execute.ts";
import type { RunContext } from "./run-context.ts";
import { serveMcp } from "./mcp.ts";
import { COMMANDS } from "./commands/index.ts";

// NS-517 (docs/decisions/2026-12-11-support-task-inputs.md): free words reach a support task only from a terminal.

const HAYSTACK = `[register]
sources = ["docs/register.md"]

[support.echo]
description = "Show the words and the named input"
command = 'echo "words:[$*] who:[$HAYSTACK_INPUT_WHO]"'
permissions = ["repository:read"]
inputs = { WHO = "whom to greet" }
`;

let root: string;
let ctx: RunContext;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "hs-words-"));
  await Bun.write(join(root, ".haystack"), HAYSTACK);
  await Bun.write(join(root, "docs/register.md"), "# Register\n\n| ID | What | Kind | State | Pri | Capability | Initiative | Needs | Owner |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n");
  ctx = { fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
});
afterAll(() => rm(root, { recursive: true, force: true }));

test("the CLI passes words to a support task as \"$@\"", async () => {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "../../../bin/hs"), "echo", "alpha", "beta"], { cwd: root, stderr: "pipe" });
  expect(p.stdout.toString() + p.stderr.toString()).toContain("words:[alpha beta]");
  expect(p.exitCode).toBe(0);
});

test("a flag that hs does not know is refused before the task runs, goes to it after --, and --last shows the last run (NS-1167)", () => {
  const hs = (...words: string[]) => {
    const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "../../../bin/hs"), ...words], { cwd: root, stderr: "pipe" });
    return { code: p.exitCode, said: p.stdout.toString() + p.stderr.toString() };
  };
  Bun.spawnSync(["git", "init", "-q"], { cwd: root }); // where the last run is kept
  for (const name of ["echo", "repo:echo"]) {
    const refused = hs(name, "alpha", "--bail");
    expect([refused.code, refused.said.includes("words:["), refused.said.includes(`hs ${name} -- --bail`)]).toEqual([2, false, true]);
  }
  expect(hs("echo", "alpha", "--", "--bail").said).toContain("words:[alpha --bail]");
  expect(hs("echo", "--input", "WHO=Ada").said).toContain("who:[Ada]");
  const last = hs("echo", "--last");
  expect([last.code, last.said.includes("repo:echo: passed"), last.said.includes("› repo:echo")]).toEqual([0, true, false]);
});

test("MCP run_capability has no args field, and words sent anyway never reach the command", async () => {
  const out: any[] = [];
  const msgs = [
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "run_capability", arguments: { name: "echo", args: ["--force"], inputs: { WHO: "agent" } } } },
  ];
  await serveMcp(ctx, { grants: ["read"], version: "test", commands: COMMANDS }, new Blob([msgs.map((m) => JSON.stringify(m)).join("\n") + "\n"]).stream(), (m) => out.push(m));
  const run = out[0].result.tools.find((t: any) => t.name === "run_capability");
  expect(Object.keys(run.inputSchema.properties)).not.toContain("args");
  // Refused, where they were dropped without a word: nothing ran.
  expect(out[1].result).toEqual({ isError: true, content: [{ type: "text", text: "run_capability does not take args here" }] });
});

test("named inputs work from MCP", async () => {
  const out: any[] = [];
  const msg = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_capability", arguments: { name: "echo", inputs: { WHO: "world" } } } };
  await serveMcp(ctx, { grants: ["read"], version: "test", commands: COMMANDS }, new Blob([JSON.stringify(msg) + "\n"]).stream(), (m) => out.push(m));
  const receipt = JSON.parse(out[0].result.content[0].text);
  expect(receipt).toMatchObject({ status: "passed", origin: "mcp" });
  expect(receipt.output_tail.join("\n")).toContain("words:[] who:[world]");
});

test("the execution layer refuses words on a request that did not enter at the CLI, naming the declared inputs", async () => {
  for (const origin of ["direct", "mcp", "requested", undefined] as const) {
    const ran: string[] = [];
    const r = await execute(ctx, { run: "r1", capability: "repo:echo", args: ["--force"], origin }, (e) => e.message && ran.push(e.message));
    expect(r.status).toBe("refused");
    expect(String((r.outputs as any).reason)).toContain("WHO");
    expect(ran.join("\n")).not.toContain("words:[");
  }
  // an empty list is no words
  expect((await execute(ctx, { run: "r2", capability: "repo:echo", args: [], origin: "direct" }, () => {})).status).toBe("passed");
});
