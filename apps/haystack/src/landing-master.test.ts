// NS-1124, NS-1125: a trunk called master lands and is pushed by its name, and hs land says that it does not push.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function repo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-master-")));
  dirs.push(dir);
  const root = join(dir, "work");
  const env = { ...process.env, NO_COLOR: "1", HAYSTACK_TELEMETRY: "off", HAYSTACK_STAYS: "0" };
  const run = (cwd: string, ...argv: string[]) => {
    const r = Bun.spawnSync(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  const git = (...a: string[]) => run(root, "git", ...a).out.trim();
  run(dir, "git", "init", "-q", "--bare", "origin.git");
  run(dir, "git", "init", "-q", "-b", "master", "work");
  git("config", "user.name", "t"), git("config", "user.email", "t@example.com");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["B.md"]\n[gate.land]\nrequires = ["lint"]\n[land]\npublish = "push"\n');
  writeFileSync(join(root, "B.md"), "# B\n\n| id | what | kind | state | pri | owner |\n|---|---|---|---|---|---|\n| A-1 | one | defect | open | P2 | ana |\n| A-2 | two | defect | open | P2 | bo |\n");
  git("add", "-A"), git("commit", "-qm", "start"), git("remote", "add", "origin", join(dir, "origin.git")), git("push", "-q", "-u", "origin", "master");
  const branch = (name: string) => (git("checkout", "-q", "-b", name), writeFileSync(join(root, `${name}.txt`), name), git("add", "-A"), git("commit", "-qm", name), git("checkout", "-q", "master"));
  return { root, git, branch, hs: (...a: string[]) => run(root, "bun", BIN, ...a) };
}

test("the queue lands on master by its name and pushes it", () => {
  const r = repo();
  r.branch("docs");
  expect(r.hs("landing", "enqueue", "docs", "--apply").out).toContain("onto master");
  const ran = r.hs("landing", "run", "--apply");
  expect([ran.code, ran.out]).toEqual([0, expect.stringContaining("published")]);
  expect(r.git("ls-remote", "origin", "refs/heads/master").split("\t")[0]).toBe(r.git("rev-parse", "master"));
  expect(r.git("ls-tree", "--name-only", "master")).toContain("docs.txt");
}, 30_000);

test("hs land pushes nothing, and says so where the settings ask for a push; it lands on master from another branch", () => {
  const r = repo();
  r.branch("docs"), r.branch("other");
  const before = r.git("rev-parse", "master");
  const landed = r.hs("land", "docs");
  expect([landed.code, landed.out]).toEqual([0, expect.stringContaining("not pushed: master moved here only")]);
  expect(r.git("ls-remote", "origin", "refs/heads/master").split("\t")[0]).toBe(before);
  r.git("checkout", "-q", "other");
  expect(r.hs("land", "docs", "--dry-run").out).toContain("master");
}, 30_000);

test("hs register --owner lists that person's items, and a name nobody has is refused with those there are (NS-1126)", () => {
  const r = repo();
  const bo = r.hs("register", "--owner", "bo");
  expect(bo.out).toContain("A-2");
  expect(bo.out).not.toContain("A-1");
  expect(r.hs("register", "--owner", "bob")).toEqual({ code: 2, out: expect.stringContaining("no item is bob's (ana, bo)") });
}, 30_000);

test("a landing that left a named lane out exits 1, though the other landed (NS-1128)", () => {
  const r = repo();
  r.branch("docs"), r.git("checkout", "-q", "-b", "clash"), writeFileSync(join(r.root, "docs.txt"), "other words"), r.git("add", "-A"), r.git("commit", "-qm", "clash"), r.git("checkout", "-q", "master");
  expect(r.hs("land", "docs", "clash")).toEqual({ code: 1, out: expect.stringContaining("LEFT OUT: clash") });
  expect(r.git("ls-tree", "--name-only", "master")).toContain("docs.txt");
}, 30_000);
