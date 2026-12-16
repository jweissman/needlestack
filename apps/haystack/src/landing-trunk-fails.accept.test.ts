// NS-601 acceptance (second agent): when the land gate fails on trunk itself, `hs landing run --apply` says so and
// blames no branch. Temp repos with a local bare origin; no network.
//
// THE CONTRACT (chosen here; the builder may refine wording but not the shape):
//  - Before bisecting, a failed batch gates trunk alone. If trunk's gate fails, there is NO bisect.
//  - Exit code is non-zero (1) and nothing lands: main and origin/main keep their SHAs.
//  - Output leads with the phrase "the gate fails on main itself" (main = the trunk branch's name), says it fails
//    "before any branch" / is not caused by the branches, shows the failing command's last stderr lines
//    (here "cannot find bun"), and ends with a "next:" line that names fixing the gate on main (mentions "main").
//  - Output has no "bisect" lines, no "culprit", no "LEFT OUT", no "left out of", no "re-queued".
//  - The entry stays whole: ONE queue entry carrying both refs, state "failed", why starting with
//    "the gate fails on main itself". No member entry is split off and re-queued.
//  - `hs next` afterwards offers a fix about main's gate (mentions the gate/support task on main), and does not
//    tell the user to fix, rebase or drop a branch good-a / good-c.
//  - Control: trunk passes, one branch breaks the gate: today's bisect is unchanged (bad branch named, good ones land).
import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readQueue } from "./landing-queue.ts";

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
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), all: r.stdout.toString() + r.stderr.toString() };
};
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));

/** The test command is environmental on trunk (`broken`) or a check that fails when bad.txt exists (branches may add it). */
function repo(mode: "env" | "content" | "npm", branches: Record<string, string>) {
  const root = tmp("hs-ns601-");
  const bare = tmp("hs-ns601-bare-");
  sh(bare, "init", "--quiet", "--bare", "-b", "main");
  sh(root, "init", "--quiet", "-b", "main");
  // "npm": a script that prints a banner on stdout and the real error on stderr, as `npm test` does when bun is missing.
  if (mode === "npm") writeFileSync(join(root, "fake-npm.sh"), "#!/bin/sh\necho '> test'\necho '> bun test'\necho 'sh: bun: command not found' >&2\nexit 127\n", { mode: 0o755 });
  const cmd = mode === "npm" ? "sh fake-npm.sh" : mode === "env" ? `sh -c 'echo cannot find bun >&2; exit 127'` : `test ! -f bad.txt`;
  writeFileSync(
    join(root, ".haystack"),
    `[register]\nsources = ["register.md"]\n[gate.land]\nrequires = ["repo:test"]\n[support.test]\ncommand = "${cmd.replace(/"/g, '\\"')}"\npermissions = ["repository:read"]\n`,
  );
  writeFileSync(join(root, "register.md"), "# Register\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  sh(root, "remote", "add", "origin", bare);
  sh(root, "push", "--quiet", "-u", "origin", "main");
  for (const [b, file] of Object.entries(branches)) {
    sh(root, "checkout", "--quiet", "-b", b, "main");
    writeFileSync(join(root, file), b + "\n");
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", b);
  }
  sh(root, "checkout", "--quiet", "main");
  return { root, bare };
}
const heads = (root: string, bare: string) => ({ main: sh(root, "rev-parse", "main"), origin: sh(bare, "rev-parse", "main") });

function trunkBroken() {
  const r = repo("env", { "good-a": "a.txt", "good-c": "c.txt" });
  expect(hs(r.root, "landing", "enqueue", "good-a,good-c", "--batch", "--apply").code).toBe(0);
  const before = heads(r.root, r.bare);
  const run = hs(r.root, "landing", "run", "--apply");
  return { ...r, before, run };
}

describe("NS-601 acceptance: the gate fails on trunk itself", () => {
  test("fixture: the support task really fails on trunk, with the stderr line (passes today)", () => {
    const r = repo("env", { "good-a": "a.txt", "good-c": "c.txt" });
    const t = hs(r.root, "support", "test");
    expect(t.code).not.toBe(0);
    expect(t.all).toContain("cannot find bun");
  }, 60_000);

  test("no bisect, exit 1, nothing lands: main and origin are unchanged", () => {
    const t = trunkBroken();
    expect(t.run.code).toBe(1);
    expect(t.run.all.toLowerCase()).not.toContain("bisect");
    expect(t.run.all.toLowerCase()).not.toContain("culprit");
    expect(heads(t.root, t.bare)).toEqual(t.before);
  }, 90_000);

  test("the message leads with 'the gate fails on main itself', shows the stderr tail and a next: line about main", () => {
    const t = trunkBroken();
    const all = t.run.all;
    expect(all).toContain("the gate fails on main itself");
    expect(all.toLowerCase()).toContain("before any branch");
    expect(all).toContain("cannot find bun");
    const next = all.split("\n").find((l) => /^\s*next:/.test(l));
    expect(next).toBeDefined();
    expect(next!).toContain("main");
    // it leads: the trunk statement comes before the stderr tail
    expect(all.indexOf("the gate fails on main itself")).toBeLessThan(all.indexOf("cannot find bun"));
  }, 90_000);

  test("neither branch is blamed or left out; the entry stays whole and failed with the trunk reason", () => {
    const t = trunkBroken();
    const all = t.run.all;
    expect(all).not.toContain("LEFT OUT");
    expect(all.toLowerCase()).not.toContain("left out");
    expect(all.toLowerCase()).not.toContain("re-queued");
    const items = readQueue(t.root).items;
    expect(items.length).toBe(1);
    expect(items[0]!.refs.length).toBe(2);
    expect(items[0]!.state).toBe("failed");
    expect(items[0]!.why ?? "").toMatch(/^the gate fails on main itself/);
    const text = `${items[0]!.why ?? ""} ${items[0]!.history.map((h) => h.reason ?? "").join(" ")}`;
    expect(text).not.toMatch(/good-[ac][^]*(culprit|fails the gate|breaks)/);
  }, 90_000);

  test("hs next afterwards offers a fix about trunk's gate, not about a branch", () => {
    const t = trunkBroken();
    const n = hs(t.root, "next");
    expect(n.all).toContain("main");
    expect(n.all.toLowerCase()).toMatch(/gate/);
    expect(n.all.toLowerCase()).toMatch(/fails on main|main's gate|gate on main/);
    expect(n.all).not.toMatch(/(fix|rebase|drop|re-?queue)[^\n]*good-[ac]/i);
  }, 90_000);

  test("npm-like task: the banner is on stdout, the real error on stderr; the failure line shows the error", () => {
    const r = repo("npm", { "good-a": "a.txt", "good-c": "c.txt" });
    expect(hs(r.root, "landing", "enqueue", "good-a,good-c", "--batch", "--apply").code).toBe(0);
    const run = hs(r.root, "landing", "run", "--apply");
    expect(run.code).toBe(1);
    expect(run.all).toContain("sh: bun: command not found");
    const why = readQueue(r.root).items[0]!.why ?? "";
    expect(why).toContain("sh: bun: command not found");
    expect(why).not.toMatch(/repo:test: > test/);
  }, 90_000);

  test("control: trunk passes, one branch breaks the gate: bisect names the bad branch and the good ones land (today)", () => {
    const r = repo("content", { "good-a": "a.txt", "bad-b": "bad.txt", "good-c": "c.txt" });
    expect(hs(r.root, "landing", "enqueue", "good-a,bad-b,good-c", "--batch", "--apply").code).toBe(0);
    const run = hs(r.root, "landing", "run", "--apply");
    expect(run.all).not.toContain("the gate fails on main itself");
    expect(run.all).toContain("bad-b");
    const subjects = sh(r.root, "log", "--format=%s", "main").split("\n");
    expect(subjects).toContain("good-a");
    expect(subjects).toContain("good-c");
    expect(subjects).not.toContain("bad-b");
    const q = readQueue(r.root).items;
    expect(q.some((i) => i.state === "landed")).toBe(true);
  }, 120_000);
});
