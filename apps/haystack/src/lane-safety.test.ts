// NS-453: lane rm --delete-branch refuses a branch no landing took. NS-452: lanes live under a steady root.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { enqueue, transition } from "./landing-queue.ts";
import { lanesHome, listLanes, newLane, readLanes, removeLane } from "./lanes.ts";

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

function commit(cwd: string, file: string) {
  writeFileSync(join(cwd, file), `${file}\n`);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
}

// The landing gate passes unless the batch contains bad.txt.
const CONFIG: HaystackConfig = {
  support: { test: { command: "test ! -f bad.txt", permissions: ["repository:read"] } },
  gate: { land: { requires: ["repo:test"] }, verify: { requires: ["repo:test"] } },
  register: { sources: ["register.md"] },
};

function repo(): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-lane-safety-")));
  sh(root, "init", "--quiet", "-b", "main");
  commit(root, "a.txt");
  commit(root, "register.md");
  return { root, config: CONFIG, runner: "test", revision: "test" };
}

const branches = (root: string) => sh(root, "branch", "--list", "lane/*");

describe("lane rm --delete-branch (NS-453)", () => {
  for (const cloneUnderMb of [10, 0]) {
    const kind = cloneUnderMb ? "clone" : "worktree";
    test(`${kind}: refused after a gate-failed landing, naming the receipt status and both ways out; --discard allows it`, async () => {
      const ctx = repo();
      const lane = await newLane(ctx.root, "L-1", { cloneUnderMb });
      commit(lane.path, "bad.txt");
      expect((await land(ctx, ["L-1"])).status).toBe("gate-failed");
      const err = await removeLane(ctx.root, "L-1", { deleteBranch: true, force: true }).catch((e: Error) => e.message);
      expect(err).toContain("gate-failed");
      expect(err).toContain("hs land L-1");
      expect(err).toContain("--discard");
      expect(branches(ctx.root)).toContain("lane/l-1");
      expect((await readLanes(ctx.root)).map((l) => l.id)).toEqual(["L-1"]);
      await removeLane(ctx.root, "L-1", { deleteBranch: true, force: true, discard: true });
      expect(branches(ctx.root)).toBe("");
    });

    test(`${kind}: allowed after a landed landing, with or without --force`, async () => {
      const ctx = repo();
      for (const id of ["L-1", "L-2"]) commit((await newLane(ctx.root, id, { cloneUnderMb })).path, `${id}.txt`);
      expect((await land(ctx, ["L-1", "L-2"])).status).toBe("landed");
      await removeLane(ctx.root, "L-1", { deleteBranch: true, force: true });
      await removeLane(ctx.root, "L-2", { deleteBranch: true });
      expect(branches(ctx.root)).toBe("");
    });
  }

  test("refused after a config-refused landing", async () => {
    const ctx = repo();
    const lane = await newLane(ctx.root, "L-1");
    commit(lane.path, "b.txt");
    // A landing that proposes loosening the gate is refused by config: stand in for it with a receipt.
    const dir = join(ctx.root, ".git", "haystack", "landings");
    await Bun.write(join(dir, "r1.json"), JSON.stringify({ id: "r1", at: new Date().toISOString(), status: "config-refused", changes: [{ branch: lane.branch, lane: "L-1", tip: sh(lane.path, "rev-parse", "HEAD") }] }));
    await expect(removeLane(ctx.root, "L-1", { deleteBranch: true })).rejects.toThrow("config-refused");
  });

  test("a lane that never had commits, and a lane with no landing at all but work, are told apart", async () => {
    const ctx = repo();
    await newLane(ctx.root, "L-1");
    await removeLane(ctx.root, "L-1", { deleteBranch: true });
    expect(branches(ctx.root)).toBe("");
    commit((await newLane(ctx.root, "L-2")).path, "b.txt");
    await expect(removeLane(ctx.root, "L-2", { deleteBranch: true })).rejects.toThrow("never been landed");
  });

  test("a commit added after a landing is not covered by it", async () => {
    const ctx = repo();
    const lane = await newLane(ctx.root, "L-1");
    commit(lane.path, "b.txt");
    await land(ctx, ["L-1"]);
    commit(lane.path, "more.txt");
    await expect(removeLane(ctx.root, "L-1", { deleteBranch: true })).rejects.toThrow("--discard");
  });

  test("a lane whose every patch landed inside another lane is covered; one patch more, or a merge, is not (NS-700)", async () => {
    const ctx = repo();
    const lower = await newLane(ctx.root, "L-1", { cloneUnderMb: 0 });
    commit(lower.path, "b.txt");
    const upper = await newLane(ctx.root, "L-2", { cloneUnderMb: 0 });
    sh(upper.path, "merge", "-q", "--ff-only", lower.branch);
    commit(upper.path, "c.txt");
    // Trunk moved, so the landing gives both commits new ids: only their patches are the same.
    commit(ctx.root, "trunk.txt");
    expect((await land(ctx, ["L-2"])).status).toBe("landed");
    commit(lower.path, "more.txt");
    await expect(removeLane(ctx.root, "L-1", { deleteBranch: true })).rejects.toThrow("--discard");
    sh(lower.path, "reset", "-q", "--hard", "HEAD~1");
    sh(lower.path, "merge", "-q", "--no-ff", "-m", "a merge", "main");
    await expect(removeLane(ctx.root, "L-1", { deleteBranch: true })).rejects.toThrow("--discard");
    sh(lower.path, "reset", "-q", "--hard", "HEAD~1");
    await removeLane(ctx.root, "L-1", { deleteBranch: true });
    expect(branches(ctx.root)).not.toContain("lane/l-1");
  });

  test("rm without --delete-branch is unaffected, and keeps the branch", async () => {
    const ctx = repo();
    const lane = await newLane(ctx.root, "L-1");
    commit(lane.path, "bad.txt");
    await land(ctx, ["L-1"]);
    await removeLane(ctx.root, "L-1", { force: true });
    expect(existsSync(lane.path)).toBe(false);
    expect(branches(ctx.root)).toContain("lane/l-1");
  });
});

describe("the lanes root (NS-452)", () => {
  const without = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    const saved = process.env.HAYSTACK_LANES;
    delete process.env.HAYSTACK_LANES;
    try {
      return await fn();
    } finally {
      if (saved !== undefined) process.env.HAYSTACK_LANES = saved;
    }
  };

  test("the default is <repo>.lanes beside the repository: not in .git, not in the working tree, not in $TMPDIR by design", async () => {
    const ctx = repo();
    await without(async () => {
      expect(lanesHome(ctx.root)).toBe(join(dirname(ctx.root), `${basename(ctx.root)}.lanes`));
      const lane = await newLane(ctx.root, "NS-1");
      expect(lane.path).toBe(join(dirname(ctx.root), `${basename(ctx.root)}.lanes`, "ns-1"));
      expect(existsSync(join(lane.path, "a.txt"))).toBe(true);
      expect(sh(ctx.root, "status", "--porcelain")).toBe("");
    });
  });

  test("[lanes] root: absolute, relative to the repository root, and ~", async () => {
    const ctx = repo();
    const abs = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-lanes-abs-"))), "steady");
    expect(lanesHome(ctx.root, abs)).toBe(abs);
    expect(lanesHome(ctx.root, "../here")).toBe(join(dirname(ctx.root), "here"));
    expect(lanesHome(ctx.root, "~/steady")).toBe(join(homedir(), "steady"));
    const lane = await newLane(ctx.root, "NS-2", { lanesRoot: abs });
    expect(lane.path).toBe(join(abs, "ns-2"));
    expect(existsSync(join(lane.path, "a.txt"))).toBe(true);
  });

  test("a lane made under the old root is still listed and removable after the root changes", async () => {
    const ctx = repo();
    const old = await newLane(ctx.root, "OLD"); // under HAYSTACK_LANES (the test temp dir), the old $TMPDIR-style root
    const moved = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-lanes-new-"))), "steady");
    const fresh = await newLane(ctx.root, "NEW", { lanesRoot: moved });
    expect(old.path.startsWith(moved)).toBe(false);
    const listed = await listLanes(ctx.root, { lanesRoot: moved });
    expect(listed.map((l) => [l.id, l.claimed, l.path]).sort()).toEqual([["NEW", true, fresh.path], ["OLD", true, old.path]]);
    await removeLane(ctx.root, "OLD", { deleteBranch: true });
    await removeLane(ctx.root, "NEW", { deleteBranch: true });
    expect(existsSync(old.path) || existsSync(fresh.path)).toBe(false);
    expect(await readLanes(ctx.root)).toEqual([]);
  });
});

describe("lane rm and the landing queue (NS-470)", () => {
  test("a lane a queued or running entry names is not removed; once the entry is done it can be", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "L-1");
    commit(a.path, "x.txt");
    const { entries } = await enqueue(ctx.root, ["L-1"], { apply: true });
    const id = entries[0]!.id;
    for (const step of [undefined, "gating", "landing"] as const) {
      if (step === "gating") transition(ctx.root, id, "gating", { apply: true });
      if (step === "landing") transition(ctx.root, id, "landing", { apply: true });
      const err = await removeLane(ctx.root, "L-1", { force: true }).catch((e: Error) => e.message);
      expect(err).toContain(`in the landing queue (${id}`);
      expect((await readLanes(ctx.root)).map((l) => l.id)).toContain("L-1");
      expect(existsSync(a.path)).toBe(true);
    }
    transition(ctx.root, id, "failed", { apply: true });
    await removeLane(ctx.root, "L-1", { force: true });
    expect((await readLanes(ctx.root)).map((l) => l.id)).not.toContain("L-1");
  });
});
