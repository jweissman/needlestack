import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProfile } from "../../../../packages/protocol/src/index.ts";
import { agentRun, brief, missingWork, repeatNudge, repeatWatch, runAgent, unbackedClaims } from "./actor.ts";
import type { RunContext } from "../../../haystack/src/execute.ts";
import { newLane } from "../../../haystack/src/lanes.ts";
import { read as readLedger } from "../../../haystack/src/ledger.ts";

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

describe("the brief (NS-128)", () => {
  test("gives exact command forms: from the root, one at a time, no pipes or redirects, edits with the Edit tool", () => {
    const text = brief({ id: 1, goal: "g", agent: "fake" }, root, { command: ["x"], format: "text", gates: ["verify"] });
    expect(text).toContain("from your copy's root, one at a time");
    expect(text).toContain("`bun bin/hs verify`");
    expect(text).toContain("no `cd`, pipes, `;`, `&&` or redirects");
    expect(text).toContain("Edit files with the Edit tool, not shell scripts");
  });
});

describe("continue-nudge (NS-104)", () => {
  test("what is missing: a diff, then a test", () => {
    expect(missingWork([])).toContain("without changing any files");
    expect(missingWork(["src/a.ts"])).toContain("src/a.ts, and no *.test.ts file is among the changes");
    expect(missingWork([], "NO CHANGE NEEDED: the parser already rejects it")).toBeUndefined();
    expect(missingWork([], "every Write in the lane is refused as a sensitive file")).toBeUndefined();
    expect(missingWork(["src/a.ts", "src/a.test.ts"])).toBeUndefined();
    expect(missingWork(["e2e/x.ts"])).toBeUndefined();
  });

  test("claiming an edit is not making it: files a summary says it edited that the diff does not show (NS-105)", () => {
    const changed = ["apps/haystack/src/lanes.ts"];
    // The NS-259 trial: the fix was real, the test was not.
    expect(unbackedClaims("Fixed listLanes in lanes.ts. Added a regression test in lanes.test.ts.", changed)).toEqual(["lanes.test.ts"]);
    expect(unbackedClaims("Updated apps/haystack/src/lanes.ts to compare real paths.", changed)).toEqual([]);
    // Mentioning a file is not claiming an edit; nor is saying what was not done or could be.
    expect(unbackedClaims("Read lanes.test.ts to understand the fixture.", changed)).toEqual([]);
    expect(unbackedClaims("I did not change work.ts; a test in lanes.test.ts would need a fixture.", changed)).toEqual([]);
    expect(unbackedClaims("NO CHANGE NEEDED: listLanes already handles it.", [])).toEqual([]);
    expect(unbackedClaims(undefined, changed)).toEqual([]);
    expect(missingWork(changed, "Added a test in lanes.test.ts.")).toContain("says you edited lanes.test.ts, and that file is not among the changes on disk");
  });

  test("an agent that stops short is resumed with what is missing until it is not", async () => {
    const { outputs, events } = await run({ resume: [process.execPath, "-e", FAKE, "{session}"] });
    expect(outputs.nudges).toHaveLength(2);
    expect(outputs.nudges[0]).toContain("without changing any files");
    expect(outputs.nudges[1]).toContain("no *.test.ts file is among the changes");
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

describe("hs agent run --lane (NS-97)", () => {
  // A fake agent that commits one file and leaves another uncommitted.
  const WORKER = `const fs = require("fs"); const { execSync } = require("child_process");
fs.writeFileSync("b.ts", "1"); execSync("git add b.ts && git -c user.name=a -c user.email=a@a commit -qm b");
fs.writeFileSync("b.test.ts", "1");
console.log(JSON.stringify({ type: "result", result: "done", session_id: "s" }));`;
  const sh = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd }).stdout.toString().trim();

  test("runs the profile in the lane, commits what is left, fetches the branch home, and records a receipt", async () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), "agent-run-")));
    sh(repo, "init", "-q", "-b", "main");
    writeFileSync(join(repo, "a.ts"), "0");
    sh(repo, "add", ".");
    sh(repo, "commit", "-qm", "a");
    const lane = await newLane(repo, "NS-1");
    expect(lane.kind).toBe("clone");
    const fake: AgentProfile = { command: [process.execPath, "-e", WORKER], format: "claude-stream-json" };
    const ctx: RunContext = { root: repo, config: { agent: { fake } } as RunContext["config"], runner: "test", revision: "test" };
    const io = { emit: () => {}, cancelled: () => false };
    const r = await agentRun(ctx, { lane: "NS-1", goal: "add b" }, io);
    const out = r.outputs as { workspace: string; files: number; lane: { branch: string; head: string; commits: number } };
    expect(r.status).toBe("passed");
    expect(out.workspace).toBe(lane.path);
    expect(out.files).toBe(2);
    expect(out.lane).toMatchObject({ branch: "lane/ns-1", commits: 2 });
    // The clone's commits are on the repository's branch; the repository's own checkout is untouched.
    expect(sh(repo, "rev-parse", "lane/ns-1")).toBe(out.lane.head);
    expect(sh(repo, "ls-tree", "--name-only", "lane/ns-1").split("\n")).toEqual(["a.ts", "b.test.ts", "b.ts"]);
    expect(sh(repo, "status", "--porcelain")).toBe("");
    expect(readLedger(repo).at(-1)).toMatchObject({ capability: "agent:fake", status: "passed" });
    await expect(agentRun(ctx, { lane: "NS-2", goal: "x" }, io)).rejects.toThrow("no lane NS-2");
    rmSync(repo, { recursive: true, force: true });
  });
});

describe("an agent repeating a failing call (NS-254)", () => {
  // A fake codex: the first turn runs the same failing apply_patch forever; resumed, it reads the nudge and edits.
  const LOOPS = `const fs = require("fs");
const say = (o) => console.log(JSON.stringify(o));
say({ type: "thread.started", thread_id: "t1" });
if (process.argv.includes("t1")) {
  fs.writeFileSync("told.log", fs.readFileSync(0, "utf8"));
  fs.writeFileSync("a.ts", "1"); fs.writeFileSync("a.test.ts", "1");
  say({ type: "item.completed", item: { type: "agent_message", text: "Edited a.ts with a test." } });
} else {
  for (let i = 0; i < 12; i++) say({ type: "item.completed", item: { type: "command_execution", command: "apply_patch", aggregated_output: "error: no patch given", exit_code: 1, status: "failed" } });
  setInterval(() => {}, 1000);
}`;

  test("three identical failures in a row are noticed; anything else resets the count", () => {
    const seen = repeatWatch(3);
    const fail = { command: "apply_patch", output: "error: no patch given", failed: true };
    expect([seen(fail), seen(fail), seen({ ...fail, failed: false }), seen(fail), seen(fail), seen(fail)]).toEqual([false, false, false, false, false, true]);
    expect(repeatNudge(fail)).toContain("You ran `apply_patch` 3 times running and it failed the same way each time:\nerror: no patch given");
  });

  test("the harness stops the loop and resumes the agent with the failure's own words; without a resume it says why it stopped", async () => {
    const codex = (extra: Partial<AgentProfile> = {}) => ({ command: [process.execPath, "-e", LOOPS], format: "codex-json" as const, timeout: 60, ...extra });
    const events: string[] = [];
    const ctx: RunContext = { root, config: { agent: { fake: codex({ resume: [process.execPath, "-e", LOOPS, "{session}"] }) } } as RunContext["config"], runner: "test", revision: "test" };
    const started = Date.now();
    const r = await runAgent(ctx, { id: 2, goal: "g", agent: "fake" }, root, { emit: (e) => events.push(e.message ?? ""), cancelled: () => false });
    const o = r.outputs as { workspace: string; files: number; nudges: string[] };
    try {
      expect(Date.now() - started).toBeLessThan(20_000); // not the timeout
      expect(events).toContain("the same command failed 3 times running: apply_patch");
      expect(o.nudges[0]).toContain("You ran `apply_patch` 3 times running");
      expect(readFileSync(join(o.workspace, "told.log"), "utf8")).toContain("error: no patch given");
      expect(o.files).toBe(3); // a.ts, a.test.ts, and the fake's told.log
    } finally {
      rmSync(o.workspace, { recursive: true, force: true });
    }

    const alone: RunContext = { ...ctx, config: { agent: { fake: codex() } } as RunContext["config"] };
    const s = await runAgent(alone, { id: 3, goal: "g", agent: "fake" }, root, { emit: () => {}, cancelled: () => false });
    const so = s.outputs as { workspace: string; reason?: string };
    rmSync(so.workspace, { recursive: true, force: true });
    expect(s.status).toBe("failed");
    expect(so.reason).toBe("stopped: `apply_patch` failed 3 times running with the same output: error: no patch given");
  }, 60_000);
});
