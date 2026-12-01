import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProfile } from "../../protocol/src/index.ts";
import { missingWork, runAgent } from "./actor.ts";
import type { RunContext } from "./execute.ts";

// A fake Claude Code: states session s1; resumed (s1 in argv) it writes code, then, resumed again, a test.
const FAKE = `const fs = require("fs");
console.log(JSON.stringify({ type: "system", session_id: "s1" }));
if (process.argv.includes("s1") && process.env.FAKE_LAZY !== "1") fs.writeFileSync(fs.existsSync("a.ts") ? "a.test.ts" : "a.ts", "1");
console.log(JSON.stringify({ type: "result", result: "done", session_id: "s1" }));`;

const root = mkdtempSync(join(tmpdir(), "actor-test-"));
writeFileSync(join(root, "README.md"), "x\n");
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function run(profile: Partial<AgentProfile>) {
  const base: AgentProfile = { command: [process.execPath, "-e", FAKE], format: "claude-stream-json", ...profile };
  const ctx: RunContext = { root, config: { agent: { fake: base } } as RunContext["config"], runner: "test", revision: "test" };
  const events: string[] = [];
  const r = await runAgent(ctx, { id: 1, goal: "g", agent: "fake" }, root, { emit: (e) => events.push(e.message ?? ""), cancelled: () => false });
  const outputs = r.outputs as { workspace: string; files: number; nudges: string[] };
  rmSync(outputs.workspace, { recursive: true, force: true });
  return { outputs, events };
}

describe("continue-nudge (NS-104)", () => {
  test("what is missing: a diff, then a test", () => {
    expect(missingWork([])).toContain("without changing any files");
    expect(missingWork(["src/a.ts"])).toContain("no test");
    expect(missingWork([], "NO CHANGE NEEDED: the parser already rejects it")).toBeUndefined();
    expect(missingWork(["src/a.ts", "src/a.test.ts"])).toBeUndefined();
    expect(missingWork(["e2e/x.ts"])).toBeUndefined();
  });

  test("an agent that stops short is resumed with what is missing until it is not", async () => {
    const { outputs, events } = await run({ resume: [process.execPath, "-e", FAKE, "{session}"] });
    expect(outputs.nudges).toHaveLength(2);
    expect(outputs.nudges[0]).toContain("without changing any files");
    expect(outputs.nudges[1]).toContain("no test");
    expect(outputs.files).toBe(2);
    expect(events.some((m) => m.endsWith(" s1"))).toBe(true); // the resume command named the session
  });

  test("resuming is bounded", async () => {
    process.env.FAKE_LAZY = "1";
    try {
      const { outputs } = await run({ resume: [process.execPath, "-e", FAKE, "{session}"], nudges: 1 });
      expect(outputs.nudges).toHaveLength(1);
      expect(outputs.files).toBe(0);
    } finally {
      delete process.env.FAKE_LAZY;
    }
  });

  test("a profile without a resume command is not nudged", async () => {
    const { outputs } = await run({});
    expect(outputs.nudges).toEqual([]);
  });
});
