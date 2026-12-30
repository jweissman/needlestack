// NS-931: a lane and those stacked on it move to a new base with their own commits alone; what cannot move is left as it was, and named.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moveOnto, planOnto, renderOnto } from "./lane-onto.ts";
import { commonDir, listLanes, newLane, readLanes, type Lane } from "./lanes.ts";

setDefaultTimeout(60_000);
for (const k of ["AUTHOR", "COMMITTER"]) (process.env[`GIT_${k}_NAME`] = "t"), (process.env[`GIT_${k}_EMAIL`] = "t@example.invalid");
const tops: string[] = [];
afterAll(() => { for (const t of tops) rmSync(t, { recursive: true, force: true }); });

const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.toString().trim();
};
const commit = (cwd: string, file: string, text = `${file}\n`, ...more: string[]) => {
  writeFileSync(join(cwd, file), text);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "-q", "-m", `${file}: ${text.trim()}`, ...more);
  return sh(cwd, "rev-parse", "HEAD");
};
const subjects = (l: Lane, base = "main") => sh(l.path, "log", "--reverse", "--format=%s", `${base}..HEAD`).split("\n").filter(Boolean);
const repo = () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "hs-onto-")));
  tops.push(top);
  const root = join(top, "repo");
  mkdirSync(root);
  sh(root, "init", "-q", "-b", "main");
  commit(root, "a.txt");
  return root;
};
/** main, a lane with two commits, and one stacked on it with one; then main goes on. */
async function stacked(cloneUnderMb = 0) {
  const root = repo();
  const low = await newLane(root, "low", { cloneUnderMb });
  commit(low.path, "low1.txt");
  commit(low.path, "low2.txt");
  if (cloneUnderMb) sh(root, "fetch", "-q", low.path, `+${low.branch}:${low.branch}`);
  const high = await newLane(root, "high", { cloneUnderMb, from: low.branch });
  commit(high.path, "high1.txt");
  commit(root, "main2.txt");
  return { root, low, high };
}
const go = async (root: string, ref: string, id: string) => moveOnto(root, {} as never, await planOnto(root, ref, id));

for (const [kind, mb] of [["worktree", 0], ["clone", 10]] as const)
  test(`a lane and the one stacked on it move together, each with its own commits (${kind})`, async () => {
    const { root, low, high } = await stacked(mb);
    expect(low.kind).toBe(kind);
    const plan = await planOnto(root, "main", "low");
    expect(plan.lanes.map((l) => [l.id, l.on, l.commits])).toEqual([["low", undefined, 2], ["high", "low", 1]]);
    expect(renderOnto(plan)).toContain("dry run: would move low and 1 stacked on it");
    expect(subjects(low, low.base)).toHaveLength(2); // a plan moves nothing
    const done = await moveOnto(root, {} as never, plan);
    expect(done.every((l) => l.moved)).toBe(true);
    const main = sh(root, "rev-parse", "main");
    expect(sh(root, "rev-parse", `${low.branch}~2`)).toBe(main);
    expect(sh(root, "rev-parse", `${high.branch}~1`)).toBe(sh(root, "rev-parse", low.branch));
    expect(sh(high.path, "rev-parse", "HEAD")).toBe(sh(root, "rev-parse", high.branch));
    expect(Object.fromEntries((await readLanes(root)).map((l) => [l.id, l.base]))).toEqual({ low: main, high: main });
    // What lands with it is shown as its own work: the two of the lane below, and its one (NS-988).
    expect(Object.fromEntries((await listLanes(root, { trunk: "main" })).map((l) => [l.id, l.ahead]))).toEqual({ low: 2, high: 3 });
    // And which stands on which is still told, with another on top of both, and moved a second time.
    const top = await newLane(root, "top", { cloneUnderMb: mb, from: high.branch });
    commit(top.path, "top1.txt");
    for (const file of ["main3.txt", "main4.txt"]) {
      commit(root, file);
      const again = await planOnto(root, "main", "low");
      expect(again.lanes.map((l) => [l.id, l.on, l.commits])).toEqual([["low", undefined, 2], ["high", "low", 1], ["top", "high", 1]]);
      expect((await moveOnto(root, {} as never, again)).every((l) => l.moved)).toBe(true);
    }
    expect(Object.fromEntries((await listLanes(root, { trunk: "main" })).map((l) => [l.id, l.ahead]))).toEqual({ low: 2, high: 3, top: 4 });
  });

test("a lane under it that was amended since: the stacked one takes its own commit alone, not the old copy", async () => {
  const { root, low, high } = await stacked();
  commit(low.path, "low2.txt", "said better\n", "--amend");
  const done = await go(root, low.branch, "high");
  expect(done.map((l) => [l.id, l.moved, l.commits])).toEqual([["high", true, 1]]);
  expect(readFileSync(join(high.path, "low2.txt"), "utf8")).toBe("said better\n");
  expect(subjects(high, low.branch)).toEqual(["high1.txt: high1.txt"]);
});

test("after the lane under it landed as copies, the stacked one moves to the trunk with its own commit alone", async () => {
  const { root, low, high } = await stacked();
  const tip = sh(root, "rev-parse", low.branch);
  // Landed squashed: no commit of the lane is on the trunk, nor any patch like one.
  sh(root, "merge", "--squash", low.branch);
  sh(root, "commit", "-q", "-m", "Land low");
  mkdirSync(join(commonDir(root), "haystack/landings"), { recursive: true });
  writeFileSync(join(commonDir(root), "haystack/landings/land-1.json"), JSON.stringify({ status: "landed", changes: [{ status: "stacked", tip }] }));
  expect((await go(root, "main", "high")).map((l) => [l.id, l.moved, l.commits])).toEqual([["high", true, 1]]);
  expect(subjects(high)).toEqual(["high1.txt: high1.txt"]);
});

test("a lane whose commit does not apply is put back as it was, named with its files, and the one on it stays", async () => {
  const { root, low, high } = await stacked();
  commit(root, "low1.txt", "main has its own\n");
  const was = [low, high].map((l) => sh(l.path, "rev-parse", "HEAD"));
  const plan = await planOnto(root, "main", "low");
  const done = await moveOnto(root, {} as never, plan);
  expect(done.map((l) => l.moved)).toEqual([false, false]);
  expect(done[0]!.why).toMatch(/^commit [0-9a-f]+ low1\.txt: low1\.txt does not apply there: low1\.txt$/);
  expect(done[1]!.why).toBe("lane low, which it stands on, was not moved");
  expect([low, high].map((l) => sh(l.path, "rev-parse", "HEAD"))).toEqual(was);
  expect(sh(low.path, "status", "--porcelain")).toBe("");
  expect(sh(low.path, "symbolic-ref", "--short", "HEAD")).toBe(low.branch);
  expect(renderOnto(plan, done)).toContain("✗ high  not moved");
});

test("two lanes cut from one commit do not stand on each other", async () => {
  const root = repo();
  const [one, two] = [await newLane(root, "one", { cloneUnderMb: 0 }), await newLane(root, "two", { cloneUnderMb: 0 })];
  commit(one.path, "1.txt");
  commit(two.path, "2.txt");
  commit(root, "main2.txt");
  expect((await planOnto(root, "main", "one")).lanes.map((l) => l.id)).toEqual(["one"]);
  expect((await planOnto(root, "main", "two")).lanes.map((l) => l.id)).toEqual(["two"]);
});

test("what would lose work or has no meaning is refused by name; uncommitted changes stay where they are", async () => {
  const { root, low, high } = await stacked();
  await expect(planOnto(root, "mian", "low")).rejects.toThrow("mian is not a commit here");
  await expect(planOnto(root, "main", "lwo")).rejects.toThrow("no lane lwo (low, high)");
  await expect(planOnto(root, "main", "high")).rejects.toThrow("stands on lane low, which has not landed: hs lane onto main low moves both");
  writeFileSync(join(high.path, "a.txt"), "half done\n");
  const done = await go(root, "main", "low");
  expect(done.map((l) => l.moved)).toEqual([true, false]);
  expect(done[1]!.why).toContain("not committed");
  expect(readFileSync(join(high.path, "a.txt"), "utf8")).toBe("half done\n");
  // Tried again once it is committed: it still knows which commits are its own.
  commit(high.path, "a.txt", "done\n");
  expect((await go(root, low.branch, "high")).map((l) => [l.moved, l.commits])).toEqual([[true, 2]]);
  expect(subjects(high, low.branch)).toEqual(["high1.txt: high1.txt", "a.txt: done"]);
});
