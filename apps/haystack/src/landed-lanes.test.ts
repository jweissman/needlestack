// NS-258: a lane that hs land took onto trunk stops showing as ahead, so the warden does not land it again.
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { renderLanding } from "./landing-record.ts";
import { adoptLane, listLanes, newLane, renderLanes } from "./lanes.ts";

// A landing is some 50 git commands, and a test here may make several: 20 s was too few on a loaded machine, with nothing hung.
setDefaultTimeout(60_000);

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

function commit(cwd: string, file: string, text = `${file}\n`) {
  writeFileSync(join(cwd, file), text);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
}

// The landing gate passes unless the batch contains bad.txt.
const CONFIG: HaystackConfig = {
  support: { test: { command: "test ! -f bad.txt", permissions: ["repository:read"] } },
  // The warden's first check is verify: here it is the same one task, so the base is green.
  gate: { land: { requires: ["repo:test"] }, verify: { requires: ["repo:test"] } },
  register: { sources: ["register.md"] },
};

function repo(config: HaystackConfig = CONFIG): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-landed-")));
  sh(root, "init", "--quiet", "-b", "main");
  commit(root, "a.txt", "one\n");
  commit(root, "register.md", "| id | what | state |\n|---|---|---|\n");
  return { root, config, runner: "test", revision: "test" };
}

const view = async (ctx: RunContext, id: string) => (await listLanes(ctx.root)).find((l) => l.id === id)!;

describe("landed lanes (NS-258)", () => {
  test("two lanes landed with rebase-ff show +0 landed", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "L-1");
    const b = await newLane(ctx.root, "L-2", { cloneUnderMb: 0 });
    commit(a.path, "b.txt");
    commit(b.path, "c.txt");
    const l = await land(ctx, ["L-1", "L-2"]);
    expect(l.status).toBe("landed");
    for (const id of ["L-1", "L-2"]) {
      const v = await view(ctx, id);
      expect(v.ahead).toBe(0);
      expect(v.landed).toMatchObject({ landing: l.id, trunk: "main", sha: l.head });
    }
    expect(renderLanes(await listLanes(ctx.root))).toContain("+0 -2 landed");
  });

  test("a squash or merge landing marks the lane landed too", async () => {
    for (const strategy of ["squash", "merge"]) {
      const ctx = repo();
      commit((await newLane(ctx.root, "L-1")).path, "b.txt");
      expect((await land(ctx, ["L-1"], { strategy })).status).toBe("landed");
      expect((await view(ctx, "L-1")).ahead).toBe(0);
    }
  });

  test("a culprit from a bisected batch, a dry run and a deferred lane stay un-landed", async () => {
    const ctx = repo({ ...CONFIG, land: { batch: 2 } });
    for (const [id, file] of [["L-1", "b.txt"], ["L-2", "bad.txt"], ["L-3", "c.txt"]] as const) commit((await newLane(ctx.root, id)).path, file);

    expect((await land(ctx, ["L-1"], { dryRun: true })).status).toBe("dry-run");
    expect((await view(ctx, "L-1")).ahead).toBe(1);

    const l = await land(ctx, ["L-1", "L-2", "L-3"]);
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "culprit", "deferred"]);
    expect((await view(ctx, "L-1")).ahead).toBe(0);
    for (const id of ["L-2", "L-3"]) {
      const v = await view(ctx, id);
      expect(v.ahead).toBe(1);
      expect(v.landed).toBeUndefined();
    }
  });

  test("a lane that truly conflicts with trunk is named with the file, and trunk, its item and the lane stay as they were (NS-100)", async () => {
    const ctx = repo();
    commit(ctx.root, "register.md", "| id | what | state |\n|---|---|---|\n| L-1 | one | open |\n");
    const a = await newLane(ctx.root, "L-1");
    commit(a.path, "a.txt", "from the lane\n");
    commit(ctx.root, "a.txt", "from trunk\n");
    const [trunk, tip] = [sh(ctx.root, "rev-parse", "main"), sh(a.path, "rev-parse", "HEAD")];
    const l = await land(ctx, ["L-1"]);
    expect(l.status).toBe("nothing-to-land");
    expect(renderLanding(l)).toContain("✗ nothing to land; main stays at");
    expect(renderLanding(l)).toContain("does not apply on the batch with rebase-ff: a.txt");
    expect(l.closed).toEqual([]);
    expect([sh(ctx.root, "rev-parse", "main"), sh(a.path, "rev-parse", "HEAD"), sh(a.path, "status", "--porcelain")]).toEqual([trunk, tip, ""]);
    expect((await view(ctx, "L-1")).ahead).toBe(1);
    expect(sh(ctx.root, "worktree", "list")).not.toContain("integration");
  });

  test("a gate-failed landing marks nothing", async () => {
    const ctx = repo();
    commit((await newLane(ctx.root, "L-1")).path, "bad.txt");
    expect((await land(ctx, ["L-1"])).status).toBe("gate-failed");
    expect((await view(ctx, "L-1")).ahead).toBe(1);
  });

  test("a new commit on a landed lane shows it ahead again", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "L-1");
    commit(a.path, "b.txt");
    await land(ctx, ["L-1"]);
    expect((await view(ctx, "L-1")).ahead).toBe(0);

    commit(a.path, "more.txt");
    expect((await view(ctx, "L-1")).ahead).toBe(1);

    // Landing the new commit lands only it, and the lane is done again.
    expect((await land(ctx, ["L-1"])).status).toBe("landed");
    expect((await view(ctx, "L-1")).ahead).toBe(0);
  });
});

test("NS-785: a lane that was rebased, or that took the name of a landed one, counts its own commits and not trunk's", async () => {
  const ctx = repo();
  const a = { path: `${ctx.root}.lanes/one` };
  sh(ctx.root, "worktree", "add", "--quiet", "-b", "one", a.path);
  await adoptLane(ctx.root, a.path, { id: "L-1" });
  commit(a.path, "a.txt");
  for (const f of ["one.txt", "two.txt", "three.txt"]) commit(ctx.root, f);
  sh(a.path, "rebase", "--quiet", "main");
  expect(await view(ctx, "L-1")).toMatchObject({ ahead: 1, behind: 0 });
  expect((await listLanes(ctx.root, { claimedAhead: true }))[0]!.ahead).toBe(1); // what hs next prints

  expect((await land(ctx, ["L-1"])).status).toBe("landed");
  // The same name, begun again from trunk: the landed tip is no part of it.
  for (const f of ["four.txt", "five.txt"]) commit(ctx.root, f);
  sh(a.path, "reset", "--quiet", "--hard", "main");
  expect((await view(ctx, "L-1")).ahead).toBe(0);
  commit(a.path, "b.txt");
  expect(await view(ctx, "L-1")).toMatchObject({ ahead: 1, behind: 0 });
});
