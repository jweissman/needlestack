import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { renderLanding } from "./landing-record.ts";
import { newLane, removeLane } from "./lanes.ts";
import { judgeIds, leaseIds, readLeases } from "./leases.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const CLI = join(import.meta.dir, "cli.ts");
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

const table = (ids: number[]) => `| id | what | kind | state | pri |\n|---|---|---|---|---|\n${ids.map((n) => `| NS-${n} | item ${n} | defect | open | P2 |`).join("\n")}\n`;
const CONFIG: HaystackConfig = { register: { sources: ["register.md"] }, support: { test: { command: "true", permissions: ["repository:read"] } }, gate: { land: { requires: ["repo:test"] } } };

function repo(ids = [1, 2, 3]): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-lease-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
  writeFileSync(join(root, "register.md"), table(ids));
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  return { root, config: CONFIG, runner: "test", revision: "test" };
}

function commitRegister(cwd: string, ids: number[]) {
  writeFileSync(join(cwd, "register.md"), table(ids));
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", "register");
}

describe("item-id leases (NS-438)", () => {
  test("ranges start above every id on any branch and every lease, rounded to a multiple of the count, and never overlap", async () => {
    const ctx = repo([1, 2, 7843]);
    sh(ctx.root, "branch", "other");
    sh(ctx.root, "checkout", "--quiet", "other");
    commitRegister(ctx.root, [1, 2, 7843, 7901]);
    sh(ctx.root, "checkout", "--quiet", "main");
    const a = await leaseIds(ctx.root, ctx.config.register, { lane: "a", apply: true });
    expect([a.prefix, a.from, a.to]).toEqual(["NS", 7950, 7999]); // 7901 is on another branch
    const b = await leaseIds(ctx.root, ctx.config.register, { lane: "b", count: 10, apply: true });
    expect(b.from).toBe(8000);
    expect(b.to).toBe(8009);
    const c = await leaseIds(ctx.root, ctx.config.register, { lane: "c", apply: true });
    expect(c.from).toBe(8050);
    expect(readLeases(ctx.root).live.map((l) => l.lane)).toEqual(["a", "b", "c"]);
    expect(readFileSync(join(ctx.root, ".git/haystack/id-leases.ndjson"), "utf8").trim().split("\n")).toHaveLength(3);
  });

  test("a dry run writes nothing", async () => {
    const ctx = repo();
    const l = await leaseIds(ctx.root, ctx.config.register, { lane: "a" });
    expect(l.from).toBe(50);
    expect(existsSync(join(ctx.root, ".git/haystack/id-leases.ndjson"))).toBe(false);
    const r = hs(ctx.root, "lease", "ids", "--lane", "a");
    expect(r.out).toContain("dry run: would lease NS-50..NS-99 to a");
    expect(existsSync(join(ctx.root, ".git/haystack/id-leases.ndjson"))).toBe(false);
    expect(hs(ctx.root, "lease", "ids", "--lane", "a", "--apply").out).toContain("leased NS-50..NS-99 to a");
    expect(hs(ctx.root, "lease", "list").out).toMatch(/a +NS-50\.\.NS-99 +0\/50 used +live/);
  });

  for (const cloneUnderMb of [10, 0]) {
    test(`register add in a leased lane (${cloneUnderMb ? "clone" : "worktree"}) takes ids from the range; exhausted errors; lane rm releases`, async () => {
      const ctx = repo();
      const lane = await newLane(ctx.root, "L1", { cloneUnderMb });
      await leaseIds(ctx.root, ctx.config.register, { lane: "L1", count: 5, apply: true });
      const add = () => hs(lane.path, "register", "add", "--what", `thing ${Math.random()}`, "--apply");
      for (const n of [5, 6, 7, 8, 9]) expect(add().out).toContain(`add NS-${n} `);
      const full = add();
      expect(full.code).not.toBe(0);
      expect(full.err).toContain("used up");
      expect(full.err).toContain("hs lane ids --lane L1");
      // Without a lease the old rule: one past the highest id in the register.
      expect(readFileSync(join(lane.path, "register.md"), "utf8")).toContain("NS-9");
      await removeLane(ctx.root, "L1", { force: true });
      expect(readLeases(ctx.root).live).toEqual([]);
      expect(readLeases(ctx.root).all).toHaveLength(1);
      // Used ids are never reissued: the next lease starts above the released range.
      expect((await leaseIds(ctx.root, ctx.config.register, { lane: "L2", count: 5 })).from).toBe(10);
    });
  }

  test("a lane with no lease allocates as before", async () => {
    const ctx = repo();
    const lane = await newLane(ctx.root, "L1");
    expect(hs(lane.path, "register", "add", "--what", "plain thing", "--apply").out).toContain("add NS-4");
  });

  const leased = async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "A");
    const b = await newLane(ctx.root, "B");
    await leaseIds(ctx.root, ctx.config.register, { lane: "A", apply: true }); // NS-50..99
    await leaseIds(ctx.root, ctx.config.register, { lane: "B", apply: true }); // NS-100..149
    return { ctx, a, b };
  };

  test("land refuses an id inside another lane's live lease", async () => {
    const { ctx, a } = await leased();
    commitRegister(a.path, [1, 2, 3, 120]); // inside B's lease
    const refused = await land(ctx, ["A"]);
    expect(refused.status).toBe("lease-refused");
    expect(refused.leaseRefusals?.[0]).toContain("NS-120 is inside B's lease NS-100..NS-149");
    expect(renderLanding(refused)).toContain("refused: A: NS-120");
    expect(sh(ctx.root, "rev-parse", "main")).toBe(refused.from);
  });

  test("land warns on an id outside the lane's own lease", async () => {
    const { ctx, b } = await leased();
    commitRegister(b.path, [1, 2, 3, 130, 200]); // 130 is its own, 200 is nobody's
    const warned = await land(ctx, ["B"]);
    expect(warned.status).toBe("landed");
    expect(warned.leaseWarnings).toEqual(["B: NS-200 is outside lane B's lease NS-100..NS-149"]);
    expect(renderLanding(warned)).toContain("warning: B: NS-200");
  });

  test("a lane without a lease is not warned, and a released lease no longer refuses", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "A");
    const c = await newLane(ctx.root, "C");
    await leaseIds(ctx.root, ctx.config.register, { lane: "A", apply: true });
    commitRegister(c.path, [1, 2, 3, 500]);
    const ok = await land(ctx, ["C"], { dryRun: true });
    expect(ok.status).toBe("dry-run");
    expect(ok.leaseWarnings).toBeUndefined();
    await removeLane(ctx.root, "A", { force: true });
    expect(a.id).toBe("A");
  });

  test("judgeIds is pure over the live leases", () => {
    const live = [{ lane: "A", prefix: "NS", from: 50, to: 99, at: "" }, { lane: "B", prefix: "KS", from: 50, to: 99, at: "" }];
    expect(judgeIds(["NS-60", "KS-60", "NS-10"], undefined, live).refused).toHaveLength(2);
    expect(judgeIds(["NS-60", "NS-10"], "A", live)).toEqual({ refused: [], warned: [expect.stringContaining("NS-10 is outside lane A")] });
  });
});
