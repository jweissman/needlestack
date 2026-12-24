// NS-451: `hs land --dry-run` inside a lane is the prediction of its landing: the same batch and gate, nothing durable. Temp repos, no network.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertUnderTmp } from "../../../test/safe-git.ts";
import { commonDir, newLane, readLanes } from "./lanes.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
/** Run hs with `cwd` as the working directory and no --root: the command finds its own repository. */
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const commit = (cwd: string, file: string) => {
  assertUnderTmp(cwd);
  writeFileSync(join(cwd, file), file);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
};

// The landing gate passes unless the batch contains bad.txt.
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-predict-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n\n[support.test]\ncommand = "test ! -f bad.txt"\npermissions = ["repository:read"]\n\n[gate.land]\nrequires = ["repo:test"]\n`);
  writeFileSync(join(root, "register.md"), "| id | what | state |\n|---|---|---|\n| T-1 | one | open |\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  return root;
}
const landings = (root: string) => {
  const dir = join(commonDir(root), "haystack", "landings");
  return existsSync(dir) ? readdirSync(dir) : [];
};

describe("hs land --dry-run inside a lane (NS-451)", () => {
  test("with no name it predicts the current lane and changes nothing durable", async () => {
    const root = repo();
    const lane = await newLane(root, "T-1", { item: "T-1" });
    commit(lane.path, "b.txt");
    const [trunk, lanesBefore] = [sh(root, "rev-parse", "main"), JSON.stringify(await readLanes(root))];

    const r = hs(lane.path, "land", "--dry-run");
    // NS-374: the one line that says what it will create and run; then only the gate's own progress lines (NS-518).
    const [first, ...rest] = r.err.trim().split("\n");
    expect(first).toMatch(/hs: land T-1 predicts the landing: /);
    for (const line of rest) expect(line).toMatch(/gate land/);
    expect(r.code).toBe(0);
    expect(r.out.split("\n")[0]).toContain("would land on main");
    expect(r.out).toContain("T-1");
    expect(r.out).toContain("proposed (not closed; dry-run): T-1");
    expect(r.out).toContain("nothing moved, closed or recorded");
    expect(r.out).not.toContain("receipt →");
    // Naming the lane gives the same answer.
    expect(hs(lane.path, "land", "T-1", "--dry-run").out.split("\n")[0]).toContain("would land on main");

    expect(sh(root, "rev-parse", "main")).toBe(trunk);
    expect(sh(root, "show", "main:register.md")).toContain("| T-1 | one | open |");
    expect(JSON.stringify(await readLanes(root))).toBe(lanesBefore);
    // A clone lane's commits are fetched home to be stacked (a real landing does the same); the branch ends at the lane's own tip.
    expect(sh(root, "rev-parse", lane.branch)).toBe(sh(lane.path, "rev-parse", "HEAD"));
    expect(landings(root)).toEqual([]);
    expect(hs(root, "landing", "history", "--days", "0").out).toContain("no landings");
    expect(sh(root, "worktree", "list")).not.toContain("integration");

    // A real landing afterwards is unaffected by the predictions.
    expect(hs(root, "land", "T-1").code).toBe(0);
    expect(landings(root)).toHaveLength(1);
  });

  test("a failing prediction names the failed requirement, as a real landing does, and exits non-zero", async () => {
    const root = repo();
    const lane = await newLane(root, "T-1");
    commit(lane.path, "bad.txt");
    const trunk = sh(root, "rev-parse", "main");
    const r = hs(lane.path, "land", "--dry-run");
    expect(r.code).toBe(1);
    expect(r.out.split("\n")[0]).toContain("gate land failed");
    expect(r.out).toContain("gate: repo:test");
    expect(sh(root, "rev-parse", "main")).toBe(trunk);
    expect(landings(root)).toEqual([]);
    // The real landing prints the same failure lines.
    const real = hs(root, "land", "T-1");
    expect(real.out).toContain("gate: repo:test");
  });

  test("NS-873: --no-gate says what would be refused without running the gate, and goes only with --dry-run", async () => {
    const root = repo();
    const lane = await newLane(root, "T-1");
    commit(lane.path, "bad.txt"); // the gate would fail for it
    const trunk = sh(root, "rev-parse", "main");
    const r = hs(lane.path, "land", "--dry-run", "--no-gate");
    expect([r.code, r.out.split("\n")[0]]).toEqual([0, "· nothing refuses this before the gate, which was not run: hs land T-1 --dry-run runs it"]);
    expect(r.err).not.toContain("gate land");
    commit(lane.path, "wip"); // its subject says nothing
    const refused = hs(lane.path, "land", "--dry-run", "--no-gate");
    expect([refused.code, refused.out.split("\n")[0]]).toEqual([1, `✗ refused before the gate; main stays at ${trunk.slice(0, 8)}`]);
    expect(refused.out).toContain('is called "wip"');
    const alone = hs(root, "land", "T-1", "--no-gate");
    expect([alone.code === 0, alone.err.includes("nothing lands without its gate")]).toEqual([false, true]);
    expect([sh(root, "rev-parse", "main"), landings(root)]).toEqual([trunk, []]);
  });

  test("uncommitted work in the lane is named, because it does not land", async () => {
    const root = repo();
    const lane = await newLane(root, "T-1");
    commit(lane.path, "b.txt");
    writeFileSync(join(lane.path, "wip.txt"), "wip");
    writeFileSync(join(lane.path, "b.txt"), "edited");
    const r = hs(lane.path, "land", "--dry-run");
    expect(r.out).toContain("warning: lane T-1 has uncommitted changes (");
    expect(r.out).toContain("wip.txt");
    expect(r.out).toContain("b.txt");
  });

  test("outside a lane, no name is still an error", () => {
    const root = repo();
    const r = hs(root, "land", "--dry-run");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("usage: hs land LANE --dry-run");
  });

  test("hs lane new points at the prediction", async () => {
    const root = repo();
    const r = hs(root, "lane", "new", "T-1");
    expect(r.code).toBe(0);
    expect(r.out).toContain("before asking to land: hs land --dry-run (in the lane)");
    expect(r.out.trim().split("\n").pop()).toBe((await readLanes(root))[0]!.path); // the path stays the last stdout line
  });
});

describe("the same prediction from a worktree lane (NS-451)", () => {
  test("a worktree lane (not a clone) predicts, names uncommitted work and records nothing", async () => {
    const root = repo();
    const lane = await newLane(root, "T-1", { cloneUnderMb: 0 });
    expect(lane.kind).toBe("worktree");
    commit(lane.path, "b.txt");
    writeFileSync(join(lane.path, "wip.txt"), "wip");
    const r = hs(lane.path, "land", "--dry-run");
    expect(r.out.split("\n")[0]).toContain("would land on main");
    expect(r.out).toContain("uncommitted changes (wip.txt)");
    expect(landings(root)).toEqual([]);
    expect(sh(root, "show", "main:register.md")).toContain("| T-1 | one | open |");
  });
});
