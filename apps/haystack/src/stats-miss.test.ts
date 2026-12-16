// NS-596: the first `hs stats` after a change (its cache bypassed) gathers its git facts in few processes, and says
// what git says. The numbers below are what a plain fixture needs; a new process per fact fails here.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
const SPY = join(import.meta.dir, "git-spy.preload.ts");
let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-statsmiss-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
};

function fixture() {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  write(".haystack", `[repository]\n[register]\nsources = ["docs/register.md"]\n`);
  write("docs/register.md", `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| R-1 | one | feature | open | P2 | runtime |\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  for (let k = 0; k < 9; k++) {
    write(`f${k}.txt`, String(k));
    git("add", "-A");
    git("commit", "-q", "-m", `change ${k}`);
  }
  git("checkout", "-q", "-b", "side");
  write("side.txt", "s");
  git("add", "-A");
  git("commit", "-q", "-m", "side work");
  git("checkout", "-q", "main");
}

function run(...args: string[]) {
  const spy = join(root, "..", `spy-${Date.now()}-${Math.random().toString(36).slice(2)}.log`);
  writeFileSync(spy, "");
  const r = Bun.spawnSync([process.execPath, "--preload", SPY, CLI, "--root", root, "--fresh", ...args], {
    cwd: root, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: { ...process.env, HS_SPY_OUT: spy },
  });
  const calls = readFileSync(spy, "utf8").split("\n").filter(Boolean);
  rmSync(spy, { force: true });
  return { out: r.stdout.toString(), err: r.stderr.toString(), calls };
}

test("a cache miss says what git says, and asks git for each fact once", () => {
  fixture();
  const { out, err } = run("stats", "--json");
  expect(err).not.toContain("error");
  const s = JSON.parse(out);
  // The facts, as git itself answers them.
  expect(s.project.head).toBe(git("rev-parse", "--short", "HEAD"));
  expect(s.project.branch).toBe("main");
  expect(s.project.commits_in_window).toBe(Number(git("rev-list", "--count", "HEAD")));
  expect(s.recent.commits.map((c: { sha: string }) => c.sha)).toEqual(git("log", "-n8", "--format=%h").split("\n"));
  expect(s.recent.commits[0].subject).toBe("change 8");
  expect(s.lanes.unlanded).toEqual([{ branch: "side", ahead: 1 }]);
});

test("a cache miss starts few git processes: one branch listing, no rev-parse", () => {
  fixture();
  const { calls } = run("stats");
  const verb = (v: string) => calls.filter((c) => c.split(" ")[0] === v).length;
  expect(verb("for-each-ref")).toBe(1);
  expect(verb("rev-parse")).toBe(0); // HEAD comes from the log, the trunk and git directories from .git's files
  expect(verb("status")).toBe(1);
  expect(verb("ls-files")).toBeLessThanOrEqual(1);
  expect(calls.length).toBeLessThanOrEqual(8);
});

test("the human summary is the same text twice over: the miss path has no state of its own", () => {
  fixture();
  const a = run("stats").out;
  const b = run("stats").out;
  expect(a).toBe(b);
  expect(a).toContain("main @ ");
});
