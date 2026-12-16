import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProfile, HaystackConfig } from "../../../../packages/protocol/src/index.ts";
import type { RunContext } from "../../../haystack/src/execute.ts";
import { readLanes } from "../../../haystack/src/lanes.ts";
import { work, workBrief } from "./work.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

const REGISTER = `# Register

| id | what | kind | state | pri | capability | owner |
|---|---|---|---|---|---|---|
| AA-1 | add the widget | requirement | open | P0 | widgets | agent |
`;

// A fake agent: first it commits bad.txt (the landing gate rejects it); sent back, it removes it.
const AGENT = `const fs = require("fs"); const { execSync } = require("child_process");
const brief = fs.readFileSync(0, "utf8");
fs.writeFileSync("brief.log", brief);
if (brief.includes("Sent back")) fs.rmSync("bad.txt", { force: true }); else fs.writeFileSync("bad.txt", "1");
fs.writeFileSync("widget.ts", "1"); fs.writeFileSync("widget.test.ts", "1");
console.log(JSON.stringify({ type: "result", result: "done", session_id: "s", total_cost_usd: Number(process.env.FAKE_COST ?? 0) }));`;

function repo(): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-work-")));
  sh(root, "init", "--quiet", "-b", "main");
  mkdirSync(join(root, "docs", "design"), { recursive: true });
  writeFileSync(join(root, "docs", "register.md"), REGISTER);
  writeFileSync(join(root, "docs", "design", "widgets.md"), "# Widgets\n\nAA-1 wants one.\n");
  writeFileSync(join(root, "docs", "notes.md"), "# Notes\n\n- 2026-12-01 fox: the widget tests are slow\n");
  writeFileSync(join(root, ".gitignore"), "brief.log\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  const fake: AgentProfile = { command: [process.execPath, "-e", AGENT], format: "claude-stream-json" };
  const config: HaystackConfig = {
    register: { sources: ["docs/register.md"] },
    support: { test: { command: "test ! -f bad.txt || (echo bad.txt is here >&2; exit 1)", permissions: ["repository:read"] } },
    gate: { land: { requires: ["repo:test"] } },
    agent: { fake },
  } as HaystackConfig;
  return { root, config, runner: "test", revision: "test" };
}

describe("hs work (NS-133)", () => {
  test("briefs from the repository's own knowledge", async () => {
    const ctx = repo();
    const b = await workBrief(ctx, "AA-1");
    expect(b).toContain("Register item AA-1");
    expect(b).toContain("docs/design/widgets.md");
    expect(b).toContain("the widget tests are slow");
    rmSync(ctx.root, { recursive: true, force: true });
  });

  test("takes the next item, sends a failed landing back, then lands it", async () => {
    const ctx = repo();
    const w = await work(ctx, {}, { emit: () => {}, cancelled: () => false });
    expect(w).toMatchObject({ status: "landed", item: "AA-1", worker: "fake" });
    expect(w.attempts.map((a) => a.landing)).toEqual(["gate-failed", "landed"]);
    expect(sh(ctx.root, "ls-tree", "--name-only", "main")).toContain("widget.ts");
    expect(await readLanes(ctx.root)).toEqual([]);
    rmSync(ctx.root, { recursive: true, force: true });
  });

  test("a red base stops work before any agent runs: nothing spent, no lane left, a note says why", async () => {
    const ctx = repo();
    writeFileSync(join(ctx.root, "bad.txt"), "already broken");
    sh(ctx.root, "add", "bad.txt");
    sh(ctx.root, "commit", "--quiet", "-m", "trunk breaks the gate");
    process.env.FAKE_COST = "3";
    try {
      const w = await work(ctx, {}, { emit: () => {}, cancelled: () => false });
      expect(w).toMatchObject({ status: "base-red", item: "AA-1", cost: 0, attempts: [] });
      expect(w.reason).toContain("gate repo:test fails");
      expect(w.reason).toContain("bad.txt is here"); // the gate's own words, not just its name
      expect(await readLanes(ctx.root)).toEqual([]);
      expect(sh(ctx.root, "branch", "--list", "lane/*")).toBe("");
      expect(readFileSync(join(ctx.root, "docs", "notes.md"), "utf8")).toContain("No agent ran");
    } finally {
      delete process.env.FAKE_COST;
      rmSync(ctx.root, { recursive: true, force: true });
    }
  });

  test("the day's cap stops work before it starts; yesterday's spend does not count", async () => {
    const ctx = repo();
    const now = new Date(2026, 11, 2, 15, 0);
    const trial = (at: Date, cost: number) => JSON.stringify({ at: at.toISOString(), item: "X", profile: "fake", rung: 0, landed: false, cost });
    mkdirSync(join(ctx.root, ".git", "haystack"), { recursive: true });
    writeFileSync(join(ctx.root, ".git", "haystack", "trials.ndjson"), [trial(new Date(2026, 11, 1, 23, 0), 50), trial(new Date(2026, 11, 2, 9, 0), 3), trial(new Date(2026, 11, 2, 10, 0), 2.5)].join("\n") + "\n");
    try {
      const w = await work(ctx, { now, daily: 5 }, { emit: () => {}, cancelled: () => false });
      expect(w).toMatchObject({ status: "capped", item: "AA-1", cost: 0, attempts: [] });
      expect(w.reason).toContain("$5.50 of today's $5 cap");
      expect(await readLanes(ctx.root)).toEqual([]);
      const ok = await work(ctx, { now, daily: 10 }, { emit: () => {}, cancelled: () => false });
      expect(ok.status).toBe("landed");
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  });

  test("a failed gate's own words reach the attempt's reason, the receipt ledger and the next try, and later gates are skipped", async () => {
    const ctx = repo();
    ctx.config.agent!.fake = { ...ctx.config.agent!.fake!, gates: ["repo:test", "repo:slow"] };
    ctx.config.support!.slow = { command: "true", permissions: ["repository:read"] };
    try {
      const w = await work(ctx, {}, { emit: () => {}, cancelled: () => false });
      expect(w.status).toBe("landed");
      expect(w.attempts[0]!.reason).toContain("repo:test: bad.txt is here");
      const ledger = readFileSync(join(ctx.root, ".git", "haystack", "receipts.ndjson"), "utf8");
      expect(ledger).toContain('"why":"bad.txt is here"');
      expect(ledger).toContain('{"name":"repo:slow","status":"skipped"}'); // the first failure stops the gates (NS-176)
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  });

  test("escalates with a note when attempts or budget run out", async () => {
    const ctx = repo();
    process.env.FAKE_COST = "3";
    try {
      const w = await work(ctx, { attempts: 3, budget: 2 }, { emit: () => {}, cancelled: () => false });
      expect(w).toMatchObject({ status: "escalated", cost: 3 });
      expect(w.attempts).toHaveLength(1);
      expect(w.reason).toContain("budget");
      expect(readFileSync(join(ctx.root, "docs", "notes.md"), "utf8")).toContain("hs work escalated AA-1");
      // The lane stays for a person to look at, and the next pass does not pick the item again.
      expect((await readLanes(ctx.root)).map((l) => l.id)).toEqual(["AA-1"]);
      expect((await work(ctx, {}, { emit: () => {}, cancelled: () => false })).status).toBe("idle");
    } finally {
      delete process.env.FAKE_COST;
      rmSync(ctx.root, { recursive: true, force: true });
    }
  });
});

test("the ladder: a cheap agent that is stuck hands the lane to the next rung, which lands it, and every attempt is a trial", async () => {
  const ctx = repo();
  // The cheap rung changes nothing and says so; the strong rung does the work and is told what was tried.
  const stuck = `const fs = require("fs"); fs.readFileSync(0, "utf8"); console.log(JSON.stringify({ type: "result", result: "I could not find where to start", session_id: "s", total_cost_usd: 0 }));`;
  const strong = `const fs = require("fs"); const b = fs.readFileSync(0, "utf8"); fs.writeFileSync("climbed.log", b.includes("A cheaper agent tried this first") ? "yes" : "no"); fs.writeFileSync("widget.ts", "1"); fs.writeFileSync("widget.test.ts", "1"); console.log(JSON.stringify({ type: "result", result: "done", session_id: "s", total_cost_usd: 0.4 }));`;
  ctx.config.agent = {
    local: { command: [process.execPath, "-e", stuck], format: "claude-stream-json" },
    claude: { command: [process.execPath, "-e", strong], format: "claude-stream-json" },
  };
  ctx.config.work = { ladder: ["local", "claude"], attempts: 1 };
  writeFileSync(join(ctx.root, ".gitignore"), "brief.log\nclimbed.log\n");
  sh(ctx.root, "commit", "--quiet", "-am", "ignore the agent logs");
  const io = { emit() {}, cancelled: () => false };
  try {
    const w = await work(ctx, {}, io);
    expect(w.status).toBe("landed");
    expect(w.worker).toBe("claude");
    expect(w.attempts.map((a) => [a.profile, a.reason?.split(":")[0]])).toEqual([["local", "no changes"], ["claude", undefined]]);
    expect(readFileSync(join(ctx.root, "widget.ts"), "utf8")).toBe("1");
    const trials = readFileSync(join(ctx.root, ".git", "haystack", "trials.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(trials.map((t) => [t.profile, t.rung, t.landed])).toEqual([["local", 0, false], ["claude", 1, true]]);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test("a requirement met without a test is sent back once for one, then handed to a person (NS-202)", async () => {
  const ctx = repo();
  // Passes every gate but writes no test; told to add one, it writes one only when ADD_TEST is set.
  const untested = `const fs = require("fs"); const b = fs.readFileSync(0, "utf8"); fs.appendFileSync("brief.log", b);
fs.writeFileSync("widget.ts", "1"); if (process.env.ADD_TEST && b.includes("Add a test that fails without your change")) fs.writeFileSync("widget.test.ts", "1");
console.log(JSON.stringify({ type: "result", result: "done", session_id: "s", total_cost_usd: 0 }));`;
  ctx.config.agent = { local: { command: [process.execPath, "-e", untested], format: "claude-stream-json" } };
  ctx.config.work = { ladder: ["local"], attempts: 3 };
  const io = { emit() {}, cancelled: () => false };
  try {
    const w = await work(ctx, {}, io);
    expect(w.status).toBe("escalated");
    expect(w.attempts).toHaveLength(2); // sent back once, not three times
    expect(w.attempts[0]!.reason).toContain("no test");
    expect(w.reason).toContain("no test");
    expect(sh(ctx.root, "ls-tree", "--name-only", "main")).not.toContain("widget.ts");
    expect(readFileSync(join(ctx.root, "docs", "notes.md"), "utf8")).toContain("hs work escalated AA-1");
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
  const again = repo();
  again.config.agent = { local: { command: [process.execPath, "-e", untested], format: "claude-stream-json" } };
  again.config.work = { ladder: ["local"], attempts: 3 };
  process.env.ADD_TEST = "1";
  try {
    const w = await work(again, {}, io);
    expect(w.status).toBe("landed");
    expect(w.attempts.map((a) => a.reason?.split(":")[0])).toEqual(["no test", undefined]);
    expect(sh(again.root, "ls-tree", "--name-only", "main")).toContain("widget.test.ts");
  } finally {
    delete process.env.ADD_TEST;
    rmSync(again.root, { recursive: true, force: true });
  }
});

test("for review, the ladder stops at a patch: trunk does not move, and the lane and its branch are gone", async () => {
  const ctx = repo();
  const strong = `const fs = require("fs"); fs.readFileSync(0, "utf8"); fs.writeFileSync("widget.ts", "1"); fs.writeFileSync("widget.test.ts", "1"); console.log(JSON.stringify({ type: "result", result: "done", session_id: "s", total_cost_usd: 0 }));`;
  ctx.config.agent = { claude: { command: [process.execPath, "-e", strong], format: "claude-stream-json" } };
  ctx.config.work = { ladder: ["claude"] };
  const trunk = sh(ctx.root, "rev-parse", "main");
  try {
    const w = await work(ctx, { land: false }, { emit() {}, cancelled: () => false });
    expect(w.status).toBe("ready");
    expect(w.patch).toContain("+++ b/widget.ts");
    expect(w.files).toBe(2);
    expect(sh(ctx.root, "rev-parse", "main")).toBe(trunk);
    expect(await readLanes(ctx.root)).toEqual([]);
    expect(sh(ctx.root, "branch", "--list", "lane/*")).toBe("");
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test("an agent that claims edits its diff does not show does not land; the next rung is told which (NS-105)", async () => {
  const ctx = repo();
  // The cheap rung writes the code and a test, then claims a third file it never touched.
  const claims = `const fs = require("fs"); fs.readFileSync(0, "utf8"); fs.writeFileSync("widget.ts", "1"); fs.writeFileSync("widget.test.ts", "1");
console.log(JSON.stringify({ type: "result", result: "Added widget.ts with a test. Updated docs/widget.md to describe it.", session_id: "s", total_cost_usd: 0 }));`;
  const strong = `const fs = require("fs"); const b = fs.readFileSync(0, "utf8"); fs.writeFileSync(${JSON.stringify(join(ctx.root, "told.log"))}, b.includes("claims edits to docs/widget.md") ? "yes" : "no"); fs.mkdirSync("docs", { recursive: true }); fs.writeFileSync("docs/widget.md", "# widget");
console.log(JSON.stringify({ type: "result", result: "Updated docs/widget.md.", session_id: "s", total_cost_usd: 0.1 }));`;
  ctx.config.agent = {
    local: { command: [process.execPath, "-e", claims], format: "claude-stream-json" },
    claude: { command: [process.execPath, "-e", strong], format: "claude-stream-json" },
  };
  ctx.config.work = { ladder: ["local", "claude"], attempts: 1 };
  writeFileSync(join(ctx.root, ".gitignore"), "brief.log\ntold.log\n");
  sh(ctx.root, "commit", "--quiet", "-am", "ignore the agent logs");
  try {
    const w = await work(ctx, {}, { emit() {}, cancelled: () => false });
    expect(w.attempts.map((a) => [a.profile, a.reason])).toEqual([["local", "claims edits to docs/widget.md that are not in its diff"], ["claude", undefined]]);
    expect(w.status).toBe("landed");
    expect(readFileSync(join(ctx.root, "told.log"), "utf8")).toBe("yes");
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});
