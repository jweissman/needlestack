import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProfile, HaystackConfig } from "../../protocol/src/index.ts";
import type { RunContext } from "./execute.ts";
import { readLanes } from "./lanes.ts";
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
fs.writeFileSync("widget.ts", "1");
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
    support: { test: { command: "test ! -f bad.txt", permissions: ["repository:read"] } },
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
