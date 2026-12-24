// NS-482: a command that reads never runs a task. hs stats, hs news and hs mission judge a mission's "ratchets" target
// from the last recorded reading; a ratchet that reads a support task (from, NS-450) ran the whole suite before.
import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
let runs: string;

const write = (p: string, t: string) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), t);
};
const hs = (...args: string[]) => {
  const p = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
};
const ran = () => (existsSync(runs) ? readFileSync(runs, "utf8").split("\n").filter(Boolean).length : 0);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-reads-"));
  runs = join(mkdtempSync(join(tmpdir(), "hs-reads-runs-")), "runs.log");
  write(".haystack", `[register]
sources = ["docs/register.md"]

[support.test]
command = "echo ran >> ${runs}; echo '7 pass'"

[ratchet.tests]
from = "repo:test"
pattern = '(\\d+) pass'
compare = "nondecreasing"
baseline = "ratchets/tests.json"

[ratchet.todos]
command = "echo ran >> ${runs}; echo 0"
baseline = "ratchets/todos.json"

[missions]
register = "docs/missions.md"
dir = "docs/missions"
`);
  write("docs/register.md", "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | one | defect | open | P2 |\n");
  write("ratchets/tests.json", '{ "value": 7 }\n');
  write("ratchets/todos.json", '{ "value": 0 }\n');
  write("docs/missions.md", "| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | keen-otter | active | 2026-12-01 | | docs/missions/1/alpha/r1/brief.md |\n");
  write("docs/missions/1/alpha/r1/brief.md", '---\ngoal: "G"\ntargets:\n  - "ratchets"\nepics: []\ninitiatives: []\nscope: "kind = defect"\n---\n\nProse.\n');
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
});

test("hs stats, hs news and hs mission run no task: with nothing recorded, the ratchets target is not observed", () => {
  for (const cmd of ["stats", "news", "mission"]) expect(hs(cmd).code).not.toBe(127);
  expect(ran()).toBe(0);
  expect(hs("mission", "targets").out).toContain("not observed: this command only reads");
  expect(ran()).toBe(0);
});

test("after a real reading, the reading commands judge it and say how old it is, still running nothing", () => {
  expect(hs("ratchets", "--run").code).toBe(0);
  const after = ran();
  expect(after).toBeGreaterThan(0);
  const m = hs("mission", "targets").out;
  expect(m).toContain("✓ ratchets");
  hs("stats");
  hs("news");
  expect(ran()).toBe(after);
});

test("a recorded reading below the baseline still fails the target without running anything", () => {
  hs("ratchets", "--run");
  const after = ran();
  write("ratchets/tests.json", '{ "value": 9 }\n');
  expect(hs("mission").out).toContain("✗ ratchets");
  expect(ran()).toBe(after);
});
