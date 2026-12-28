// NS-740: "specs that cost more than 5 s and were red for the last three nightly runs", from what GitHub said to what hs repo nightly prints. The six
// fixtures are the outside review's (docs/design/2026-12-23-medallion-pipeline-review.md), with those of the limits the review names beside them.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { nightly, renderNightly } from "./views/nightly.ts";
import type { Run, TestFile } from "./mirror.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const HS = new URL("./cli.ts", import.meta.url).pathname;

let root: string;
let dir: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-nightly-")));
  made.push(root);
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root, stdin: "ignore" });
  writeFileSync(join(root, "r.md"), "| id | what | kind | state | capability |\n|---|---|---|---|---|\n| A-1 | it flickers | defect | open | lamp |\n");
  writeFileSync(join(root, "atlas.md"), "# Atlas\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → a.test.ts › `lights`\n");
  writeFileSync(join(root, "a.test.ts"), 'import { test } from "bun:test";\ntest("lights", () => {});\n');
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "atlas.md"\n');
  for (const args of [["add", "-A"], ["commit", "-qm", "one"]]) Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdin: "ignore" });
  dir = join(root, ".git/haystack/mirror/github");
  mkdirSync(join(dir, "tests"), { recursive: true });
});

const red = (ms: number | null, more: Partial<TestFile> = {}): TestFile => ({ report: "j", file: "a.test.ts", ms, timed: ms === null ? null : "suite", cases: [{ name: "lights", status: "failed", ms: 1 }], ...more });
const green = (ms: number, more: Partial<TestFile> = {}): TestFile => red(ms, { cases: [{ name: "lights", status: "passed", ms: 1 }], ...more });
/** A run on the day of its number. `tests` undefined: it published none. */
function ran(id: number, tests: TestFile[] | undefined, more: Partial<Run> = {}) {
  const at = `2026-12-${String(id).padStart(2, "0")}T08:00:00Z`;
  const run: Run = { id, attempt: 1, workflow: "Nightly", path: ".github/workflows/nightly.yml", event: "schedule", branch: "main", sha: `sha${id}`, conclusion: "failure", created_at: at, started_at: at, completed_at: at, observed_at: "2026-12-20T10:00:00.000Z", reports: tests ? "kept" : "expired", jobs: [], ...more };
  if (tests) writeFileSync(join(dir, "tests", `${run.id}-${run.attempt}.json.gz`), gzipSync(JSON.stringify(tests)));
  appendFileSync(join(dir, "runs.ndjson"), `${JSON.stringify(run)}\n`);
}
const hs = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, HS, "--root", root, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  expect(r.stderr.toString()).toBe("");
  return r.stdout.toString();
};
/** The report's rows about files, and the runs it chose. */
const asked = (...params: string[]) => {
  const { rows } = JSON.parse(hs("facts", "report", "slow-reds", ...params, "--json")) as { rows: Record<string, string>[] };
  return { files: rows.filter((r) => r.verdict !== "run").map((r) => [r.verdict, r.file, r.took_s, r.why]), runs: rows.filter((r) => r.verdict === "run").map((r) => r.runs), blind: rows.filter((r) => r.verdict === "run" && r.why).map((r) => [r.runs, r.why]) };
};

test("three scheduled reds just over the limit are confirmed, whatever ran by hand between them", () => {
  ran(1, [red(5001)]);
  ran(2, [red(5001)]);
  ran(3, [green(1)], { event: "workflow_dispatch" });
  ran(4, [red(5001)]);
  expect(asked()).toEqual({ files: [["confirmed", "a.test.ts", "5.0 5.0 5.0", ""]], runs: ["4-1", "2-1", "1-1"], blind: [] });
});

test("one quick night, or one at the limit exactly, rules a file out; so does a green one, though older nights were red", () => {
  const b = (ms: number) => red(ms, { file: "b.test.ts" });
  const c = (ms: number, f: typeof green = red) => f(ms, { file: "c.test.ts" });
  ran(1, [red(7000), b(6000), c(7000)]);
  ran(2, [red(2000), b(5000), c(7000)]);
  ran(3, [red(6000), b(6000), c(7000)]);
  ran(4, [red(6000), b(6000), c(7000, green)]);
  expect(asked().files).toEqual([]);
  expect(asked("seconds=4.9").files).toEqual([["confirmed", "b.test.ts", "6.0 6.0 5.0", ""]]); // 5 s is over 4.9, and the other two are still out
});

test("a night with no results leaves it open, and is named even where no file can be", () => {
  ran(1, [red(6200)]);
  ran(2, undefined);
  ran(3, [red(7100)]);
  expect(asked()).toEqual({ files: [["cannot tell", "a.test.ts", "7.1 ? 6.2", "no results of 2-1"]], runs: ["3-1", "2-1", "1-1"], blind: [["2-1", "no results: expired"]] });
});

test("a night counts once: by its latest attempt, and however often its report was uploaded", () => {
  ran(1, [red(6000)]);
  ran(2, [red(6000)]);
  ran(2, [red(6500), red(6500, { report: "again" })], { attempt: 2 });
  expect(asked()).toEqual({ files: [["cannot tell", "a.test.ts", "6.5 6.0", "only 2 of 3 runs are mirrored"]], runs: ["2-2", "1-1"], blind: [] });
  ran(3, [red(6000)]);
  ran(3, [green(6000)], { attempt: 2 });
  expect(asked().files).toEqual([]); // it passed when it was tried again
});

test("only the workflow and the branch asked about count, by the whole name", () => {
  for (const n of [1, 2, 3]) ran(n, [red(6000)]);
  for (const n of [4, 5, 6]) ran(n, [green(1)], { path: ".github/workflows/other-nightly.yml" });
  for (const n of [7, 8, 9]) ran(n, [green(1)], { path: "tools/.github/workflows/nightly.yml" });
  expect(asked().files).toHaveLength(1);
  for (const n of [10, 11, 12]) ran(n, [red(9000, { file: "b.test.ts" })], { branch: "next" });
  expect(asked("branch=main")).toEqual({ files: [["confirmed", "a.test.ts", "6.0 6.0 6.0", ""]], runs: ["3-1", "2-1", "1-1"], blind: [] });
  expect(asked().files).toEqual([["confirmed", "b.test.ts", "9.0 9.0 9.0", ""]]); // the newest run's branch, and never two mixed
});

test("what is not known is said, and never guessed: a time not given, two that disagree, an earlier attempt's report, a file not reported", () => {
  const night = (n: number, a: TestFile[]) => ran(n, [...a, green(1, { file: "other.test.ts" })]);
  night(1, [red(6000)]);
  night(2, [red(6000)]);
  const why = (files: TestFile[], more: Partial<Run> = {}) => {
    const log = readFileSync(join(dir, "runs.ndjson"), "utf8");
    ran(3, [...files, green(1, { file: "other.test.ts" })], more);
    const got = asked().files;
    writeFileSync(join(dir, "runs.ndjson"), log);
    rmSync(join(root, ".git/haystack/facts.db"));
    return got.map((f) => `${f[0]}: ${f[3]}`);
  };
  expect(why([red(6000, { timed: "cases" })])).toEqual(["cannot tell: its own time is not known in 3-1"]);
  expect(why([red(null)])).toEqual(["cannot tell: its own time is not known in 3-1"]);
  expect(why([red(0, { timed: undefined })])).toEqual(["cannot tell: its own time is not known in 3-1"]); // as mirrors kept it until 2026-12-23
  expect(why([red(6000), red(2000, { report: "shard 2" })])).toEqual(["cannot tell: its own time is not known in 3-1"]);
  expect(why([red(6000), red(8000, { report: "shard 2" })])).toEqual(["confirmed: "]); // they disagree, and not about the limit
  expect(why([red(6000, { earlier: true })], { attempt: 2 })).toEqual(["cannot tell: only an earlier attempt's report in 3-2"]);
  expect(why([])).toEqual(["cannot tell: not in the results of 3-1"]);
  expect(why([red(2000)])).toEqual([]);
});

test("hs repo nightly says it in words, with what those files prove now, and what the runs could not show", () => {
  expect(hs("repo", "nightly")).toContain("  no such runs are mirrored here\nconfirmed   none, among what those runs show\n");
  ran(1, [red(6000)]);
  ran(2, [red(6000)]);
  ran(3, [red(6000)]);
  const text = hs("repo", "nightly");
  expect(text).toStartWith("nightly.yml: spec files red and over 5 s in each of its last 3 scheduled runs\n  3-1 at sha3\n  2-1 at sha2\n  1-1 at sha1\nconfirmed   1\n  a.test.ts  6.0 6.0 6.0 s\n      proves now  lamp: it lights (open: A-1)\n");
  expect(text).toContain("  · CI: 3 runs, 2026-12-01 to 2026-12-03, last refreshed 2026-12-20 10:00 UTC");
  ran(4, [green(1)]);
  expect(hs("repo", "nightly")).toContain("  4-1 at sha4 · failed, with every published test passing: what failed published no report\n");
  expect(hs("repo", "nightly")).toContain("confirmed   none, among what those runs show\n");
  expect(JSON.parse(hs("repo", "nightly", "nightly.yml", "--runs", "1", "--json"))).toMatchObject({ schema: 1, confirmed: [], cannot_tell: [], runs: [{ runs: "4-1" }] });
}, 20_000);

test("each layer reads only the one below: the report is only SQL, and the command's view only asks named reports", async () => {
  const src = new URL(".", import.meta.url).pathname;
  // A view's imports are held by [boundary.views] in .haystack (hs boundaries); the reports are SQL, and import a type.
  const files = [...new Bun.Glob("**/*.ts").scanSync(src)].filter((f) => /^(views\/.*|(nightly|flow|stake)-reports)\.ts$/.test(f)).sort();
  expect(files).toEqual(["flow-reports.ts", "nightly-reports.ts", "stake-reports.ts", "views/behind.ts", "views/flow.ts", "views/nightly.ts", "views/stake.ts"]);
  for (const file of files) {
    const text = readFileSync(join(src, file), "utf8");
    if (!file.startsWith("views/")) expect([...text.matchAll(/^import .*$/gm)].map(String)).toEqual(['import type { Gold } from "./gold.ts";']);
    expect(text).not.toMatch(/import\(|require\(|\bBun\.|\bprocess\.|\bfetch\(|from "(bun|node):/);
  }
  // So it can be asked with nothing behind it: every fact it shows came through `ask`.
  const calls: string[] = [];
  const answers: Record<string, Record<string, unknown>[]> = {
    "slow-reds": [{ verdict: "cannot tell", file: "x.test.ts", took_s: "9.0 ? 9.0", runs: "3-1 2-1 1-1", commits: "c b a", why: "no results of 2-1" }, { verdict: "run", file: "", took_s: "", runs: "2-1", commits: "b", why: "no results: expired" }],
    "proves-now": [{ spec: "x.test.ts", pin: "p", claim: "it holds", capability: "cap", items: "" }],
  };
  const told = (name: string) => ({ asked: true, rows: answers[name]!, coverage: [{ scope: "history", of: "ci", missing: false, says: `about ${name}` }] });
  const got = (await nightly((async (plan: string, params: unknown) => (calls.push(`${plan} ${JSON.stringify(params)}`), { reds: told("slow-reds"), proves: told("proves-now") })) as never, { workflow: "n.yml", runs: 3, seconds: 5 }))!;
  expect(calls).toEqual(['nightly {"workflow":"n.yml","runs":3,"seconds":5}']);
  expect(renderNightly(got)).toBe("n.yml: spec files red and over 5 s in each of its last 3 scheduled runs\n  2-1 at b · no results: expired\nconfirmed   none, among what those runs show\ncannot tell 1\n  x.test.ts  9.0 ? 9.0 s · no results of 2-1\n      proves now  cap: it holds\n  · about slow-reds\n  · about proves-now");
});
