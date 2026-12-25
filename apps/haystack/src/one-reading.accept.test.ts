// Two findings of an outside review, as behaviour. One report speaks of one set of runs: what its coverage says of runs is about the runs its rows
// came from. And facts that were kept and brought up to date are the facts a rebuild gives, when a mirrored test file is moved, put back or mended.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Run, TestFile } from "./mirror.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const HS = new URL("./cli.ts", import.meta.url).pathname;

let root: string;
let dir: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-one-reading-")));
  made.push(root);
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root, stdin: "ignore" });
  writeFileSync(join(root, "r.md"), "| id | what | kind | state |\n|---|---|---|---|\n| A-1 | it flickers | defect | open |\n");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
  for (const args of [["add", "-A"], ["commit", "-qm", "one"]]) Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdin: "ignore" });
  dir = join(root, ".git/haystack/mirror/github");
  mkdirSync(join(dir, "tests"), { recursive: true });
});

const spec = (status: "passed" | "failed", file = "a.test.ts"): TestFile => ({ report: "j", file, ms: 6100, timed: "suite", cases: [{ name: "t", status, ms: 1 }] });
const red = [spec("failed")];
const green = [spec("passed")];
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;
const testsOf = (id: number, attempt = 1) => join(dir, "tests", `${id}-${attempt}.json.gz`);
/** A failed scheduled nightly on the day of its number. `tests` undefined: its results were not kept. */
function ran(id: number, tests: TestFile[] | undefined, more: Partial<Run> = {}) {
  const at = `${day(id)}T08:00:00Z`;
  const run: Run = { id, attempt: 1, workflow: "Nightly", path: ".github/workflows/nightly.yml", event: "schedule", branch: "main", sha: `sha${id}`, conclusion: "failure", created_at: at, started_at: at, completed_at: at, observed_at: "2026-12-20T10:00:00.000Z", reports: tests ? "kept" : "expired", jobs: [], ...more };
  if (tests) writeFileSync(testsOf(run.id, run.attempt), gzipSync(JSON.stringify(tests)));
  appendFileSync(join(dir, "runs.ndjson"), `${JSON.stringify(run)}\n`);
}
const hs = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, HS, "--root", root, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  expect(r.stderr.toString()).toBe("");
  return r.stdout.toString();
};

/** What the coverage of a report says about runs. A count it does not give is 0, and dates it does not give are none. */
function ofRuns(says: string) {
  const n = (re: RegExp) => Number(re.exec(says)?.[1] ?? 0);
  return { runs: n(/CI: (\d+) runs?\b/), dates: /(\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d)/.exec(says)?.slice(1) ?? [], blind: n(/(\d+) [^\n]*kept no test results/), silent: n(/(\d+) failed with every published test passing/) };
}
const report = (...params: string[]) => {
  const got = JSON.parse(hs("facts", "report", "slow-reds", ...params, "--json")) as { rows: Record<string, string>[]; coverage: { says: string }[] };
  return { confirmed: got.rows.filter((r) => r.verdict === "confirmed").map((r) => r.file), chosen: got.rows.filter((r) => r.verdict === "run").map((r) => r.runs), said: ofRuns(got.coverage.map((c) => c.says).join("\n")) };
};
const three = (from: number, to: number, more: { blind?: number; silent?: number } = {}) => ({ runs: 3, dates: [day(from), day(to)], blind: 0, silent: 0, ...more });

test("newer runs of another branch, their results not kept, are not in the coverage of a branch's report", () => {
  for (const n of [1, 2, 3]) ran(n, red);
  for (const n of [4, 5, 6]) ran(n, undefined, { branch: "other" });
  expect(report("branch=main")).toEqual({ confirmed: ["a.test.ts"], chosen: ["3-1", "2-1", "1-1"], said: three(1, 3) });
});

test("another branch's runs that failed with every test passing are not counted", () => {
  for (const n of [1, 2, 3]) ran(n, red);
  for (const n of [4, 5, 6]) ran(n, green, { branch: "other" });
  expect(report("branch=main").said).toEqual(three(1, 3));
});

test("with no branch given, coverage is about the newest run's branch, as the rows are", () => {
  ran(1, red);
  ran(2, red);
  ran(3, green, { branch: "other" });
  ran(4, undefined, { branch: "other" });
  ran(5, undefined, { branch: "other" });
  ran(6, red);
  expect(report()).toEqual({ confirmed: ["a.test.ts"], chosen: ["6-1", "2-1", "1-1"], said: three(1, 6) });
});

test("a retried run counts once in the coverage, by its latest attempt", () => {
  ran(1, red);
  ran(2, red);
  ran(3, undefined);
  ran(3, red, { attempt: 2 });
  expect(report()).toEqual({ confirmed: ["a.test.ts"], chosen: ["3-2", "2-1", "1-1"], said: three(1, 3) });
});

test("another workflow whose file name ends the same way is not in the coverage", () => {
  for (const n of [1, 2, 3]) ran(n, red);
  for (const n of [4, 5, 6]) ran(n, undefined, { path: ".github/workflows/x-nightly.yml" });
  expect(report()).toEqual({ confirmed: ["a.test.ts"], chosen: ["3-1", "2-1", "1-1"], said: three(1, 3) });
});

test("a branch with no runs gets no dates or counts from the runs of others", () => {
  for (const n of [1, 2, 3]) ran(n, undefined);
  expect(report("branch=nowhere")).toMatchObject({ chosen: [], said: { runs: 0, dates: [], blind: 0, silent: 0 } });
});

test("what the chosen runs really could not show is still said", () => {
  ran(1, green); // failed, and every test passed
  ran(2, undefined);
  ran(3, red);
  ran(3, undefined, { attempt: 2 }); // the latest attempt is the one that counts
  for (const n of [4, 5, 6]) ran(n, red, { branch: "other" });
  expect(report("branch=main")).toMatchObject({ chosen: ["3-2", "2-1", "1-1"], said: three(1, 3, { blind: 2, silent: 1 }) });
});

test("hs repo nightly says of its runs what is true of them", () => {
  ran(1, red);
  ran(2, red);
  for (const n of [3, 4, 5]) ran(n, undefined, { branch: "other" });
  ran(6, red);
  const text = hs("repo", "nightly");
  expect(text).toContain("confirmed   1\n  a.test.ts");
  expect(ofRuns(text)).toEqual(three(1, 6));
});

/** What the facts say of each run attempt and its test files. */
function facts() {
  const ask = (sql: string) => (JSON.parse(hs("facts", "query", sql, "--json")) as { rows: Record<string, unknown>[] }).rows;
  return ask("select r.key, r.reports, (select count(*) from test_file f where f.run = r.key) files, (select count(*) from test_case c join test_file f on f.id = c.test_file where f.run = r.key) cases from ci_run r order by r.key");
}
/** The facts kept and brought up to date, then the facts with facts.db deleted. */
function keptAndRebuilt() {
  const kept = facts();
  rmSync(join(root, ".git/haystack/facts.db"));
  return { kept, rebuilt: facts() };
}
const run = (key: string, reports: string, n: number) => ({ key, reports, files: n, cases: n });
const two = [spec("failed"), spec("passed", "b.test.ts")];

test("a test file moved away after it was read: the next question says what a rebuild says", () => {
  ran(1, green);
  ran(3, two);
  expect(facts()).toEqual([run("1-1", "kept", 1), run("3-1", "kept", 2)]);
  renameSync(testsOf(3), join(root, "aside.gz"));
  const want = [run("1-1", "kept", 1), run("3-1", "lost", 0)];
  expect(keptAndRebuilt()).toEqual({ kept: want, rebuilt: want });
});

test("a test file put back: its rows return once, as a rebuild has them", () => {
  ran(1, green);
  ran(3, two);
  renameSync(testsOf(3), join(root, "aside.gz"));
  expect(facts()).toEqual([run("1-1", "kept", 1), run("3-1", "lost", 0)]);
  renameSync(join(root, "aside.gz"), testsOf(3));
  const want = [run("1-1", "kept", 1), run("3-1", "kept", 2)];
  expect(keptAndRebuilt()).toEqual({ kept: want, rebuilt: want });
});

test("a test file that could not be read, replaced by a good one, is read", () => {
  ran(1, green);
  ran(3, two);
  writeFileSync(testsOf(3), "not gzip");
  expect(facts()).toEqual([run("1-1", "kept", 1), run("3-1", "unreadable", 0)]);
  writeFileSync(testsOf(3), gzipSync(JSON.stringify(two)));
  const want = [run("1-1", "kept", 1), run("3-1", "kept", 2)];
  expect(keptAndRebuilt()).toEqual({ kept: want, rebuilt: want });
});
