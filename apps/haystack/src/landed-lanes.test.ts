// NS-258: a lane that hs land took onto trunk stops showing as ahead, so the warden does not land it again.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./execute.ts";
import { land } from "./land.ts";
import { listLanes, newLane, renderLanes } from "./lanes.ts";
import { round } from "./warden.ts";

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
  test("two lanes landed with rebase-ff show +0 landed, and the warden proposes neither", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "L-1");
    const b = await newLane(ctx.root, "L-2", { cloneUnderMb: 0 });
    commit(a.path, "b.txt");
    commit(b.path, "c.txt");
    const before = await round(ctx);
    expect(before.steps.filter((s) => s.argv[0] === "land").map((s) => s.argv[1])).toEqual(["L-1", "L-2"]);

    const l = await land(ctx, ["L-1", "L-2"]);
    expect(l.status).toBe("landed");
    for (const id of ["L-1", "L-2"]) {
      const v = await view(ctx, id);
      expect(v.ahead).toBe(0);
      expect(v.landed).toMatchObject({ landing: l.id, trunk: "main", sha: l.head });
    }
    expect(renderLanes(await listLanes(ctx.root))).toContain("+0 -2 landed");
    expect((await round(ctx)).steps.filter((s) => s.argv[0] === "land")).toEqual([]);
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
    expect((await round(ctx)).steps.filter((s) => s.argv[0] === "land").map((s) => s.argv[1])).toEqual(["L-1"]);

    // Landing the new commit lands only it, and the lane is done again.
    expect((await land(ctx, ["L-1"])).status).toBe("landed");
    expect((await view(ctx, "L-1")).ahead).toBe(0);
  });
});
