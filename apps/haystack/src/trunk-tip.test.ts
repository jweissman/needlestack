// NS-724: what is read is measured from the trunk's upstream while the local trunk only lags behind it.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { context } from "./commands/kit.ts";
import { asked } from "./asking.ts";
import { listLanes, trunkTip } from "./lanes.ts";

const temp = realpathSync(mkdtempSync(join(tmpdir(), "hs-tip-")));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
let n = 0;
let root = "";
const git = (cwd: string, ...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd, stdin: "ignore", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${a[0]}: ${r.stderr}`);
  return r.stdout.toString().trim();
};
const commit = (cwd: string, file: string) => (writeFileSync(join(cwd, file), "x\n"), git(cwd, "add", "-A"), git(cwd, "commit", "-qm", file));
const question = async (cwd: string, sql: string) => (await asked(await context(cwd), sql))!.rows;

/** A clone whose main is two commits behind origin/main, with a lane cut from origin/main: `${root}-lane`. */
beforeEach(() => {
  const origin = join(temp, `origin${++n}`);
  root = join(temp, `clone${n}`);
  git(temp, "init", "-q", "-b", "main", origin);
  writeFileSync(join(origin, ".haystack"), "[register]\nsources = []\n");
  commit(origin, "one");
  git(temp, "clone", "-q", origin, root);
  commit(origin, "two");
  commit(origin, "three");
  git(root, "fetch", "-q");
  git(root, "worktree", "add", "-q", "-b", "topic", `${root}-lane`, "origin/main");
});

test("a lane cut from origin/main has changed what it changed, not what a lagging main has yet to take in", async () => {
  const lane = `${root}-lane`;
  expect(trunkTip(lane)).toBe("origin/main");
  expect(await question(lane, "select path from changed")).toEqual([]);
  expect(await question(lane, "select subject from trunk_commit order by subject")).toEqual([{ subject: "one" }, { subject: "three" }, { subject: "two" }]);
  commit(lane, "mine");
  expect(await question(lane, "select path, how from changed")).toEqual([{ path: "mine", how: "A" }]);
  expect(await listLanes(root)).toMatchObject([{ id: "topic", ahead: 1, behind: 0 }]);
});

test("a trunk with commits of its own is the trunk, and so is one level with its upstream or without one", () => {
  commit(root, "local");
  expect(trunkTip(root)).toBe("main");
  git(root, "reset", "-q", "--hard", "origin/main");
  expect(trunkTip(root)).toBe("main");
  git(root, "reset", "-q", "--hard", "HEAD~1");
  expect(trunkTip(root)).toBe("origin/main");
  expect(trunkTip(root, "topic")).toBe("topic");
  git(root, "branch", "-q", "--unset-upstream", "main");
  expect(trunkTip(root)).toBe("main");
});

test("a checkout with no local main measures from origin's", () => {
  git(root, "checkout", "-q", "--detach");
  git(root, "branch", "-qD", "main");
  expect(trunkTip(root)).toBe("origin/main");
  git(root, "remote", "remove", "origin");
  expect(trunkTip(root)).toBe("HEAD");
});

test("that the trunk is behind its upstream is asked of git once and kept for the next command; that it is not, is asked again (NS-787)", () => {
  const kept = join(root, ".git/haystack/behind.txt");
  const pairs = () => (existsSync(kept) ? readFileSync(kept, "utf8").trim().split("\n") : []);
  const sha = (ref: string) => Bun.spawnSync(["git", "rev-parse", ref], { cwd: root }).stdout.toString().trim();
  // Clones made in one second hold the same commits, which this process then knows from the tests above: this one's are its own.
  commit(join(temp, `origin${n}`), "kept");
  git(root, "fetch", "-q");
  expect(trunkTip(root)).toBe("origin/main");
  expect(pairs()).toEqual([`${sha("main")} ${sha("origin/main")}`]);
  commit(root, "of its own");
  const no = `${sha("main")} ${sha("origin/main")}`;
  expect(trunkTip(root)).toBe("main");
  expect(pairs()).not.toContain(no);
  // What is kept is believed: this pair is not true, and says so only by being read.
  commit(root, "another");
  writeFileSync(kept, `${sha("main")} ${sha("origin/main")}\n`);
  expect(trunkTip(root)).toBe("origin/main");
});
