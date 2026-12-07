import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { execute, type RunContext } from "./execute.ts";
import { runGate } from "./gate.ts";
import { loadHandlers } from "./handlers.ts";

// NS-308: core (execute.ts, gate.ts) imports nothing above it. The capabilities and gate rules that live above core
// register themselves; once loaded, dispatch by name reaches them exactly as before.

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-handlers-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a thing | defect | open | P2 |\n| X-2 | another | feature | closed | P2 |\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = (): RunContext => ({ root, runner: "test", revision: "abc1234", config: { register: { sources: ["register.md"] }, gate: { meter: { requires: ["health >= 0"] } } } as unknown as HaystackConfig });

test("capabilities above core answer by name once their layer has registered them", async () => {
  loadHandlers();
  loadHandlers(); // idempotent
  const register = await execute(ctx(), { run: "r1", capability: "register" }, () => {});
  expect([register.status, (register.outputs as { count: number }).count]).toEqual(["passed", 2]);
  const punch = await execute(ctx(), { run: "r2", capability: "punchlist" }, () => {});
  expect((punch.outputs as { punchlist: { item: { id: string } }[] }).punchlist.map((p) => p.item.id)).toEqual(["X-1"]);
  const stats = await execute(ctx(), { run: "r3", capability: "stats" }, () => {});
  expect(stats.status).toBe("passed");
});

test("a gate rule above core (the meter) is judged through the registered rule", async () => {
  loadHandlers();
  const g = await runGate(ctx(), "meter");
  expect(g.passed).toBe(true);
  expect(g.requirements[0]!.detail[0]).toMatch(/^health \d+/);
});
