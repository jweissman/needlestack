// NS-660: a question is one SELECT with every parameter given, asked read-only; the shipped reports say what they mean, and
// an answer about CI says what it cannot see.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Run, TestFile } from "./mirror.ts";
import { ask, caveats, given, parametersOf, reader, REPORTS, table } from "./fact-reports.ts";
import { warehouse, warehousePath } from "./warehouse.ts";

let root: string;
let path: string;
const CLI = new URL("./cli.ts", import.meta.url).pathname;
const hs = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, CLI, "--root", root, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const report = (name: string, params = {}) => ask(path, REPORTS[name]!.sql, { ...REPORTS[name]!.params, ...params }).rows;

/** Six nights: `slow` jumps after the third; `bad` fails on nights 2, 4 and 5; night 6 is red with every test passing; night 1 kept nothing. */
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "hs-questions-"));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root, stdin: "ignore" });
  writeFileSync(join(root, "r.md"), "| id | what | kind | state |\n|---|---|---|---|\n| A-1 | one | defect | open |\n");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["r.md"]\n\n[report.nights]\ndescription = "runs since a day"\nsql = "select run from ci_run where at >= $since order by run"\nparams = { since = "2026-12-05" }\n`);
  const dir = join(root, ".git", "haystack", "mirror", "github");
  mkdirSync(join(dir, "tests"), { recursive: true });
  const night = (n: number, workflow: string, sha: string, tests?: TestFile[], jobs: [string, string][] = []) => {
    const run: Run = { id: n, attempt: 1, workflow, path: `.github/workflows/${workflow}.yml`, event: "schedule", branch: "main", sha, conclusion: "failure", created_at: `2026-12-0${n % 10}T08:00:00Z`, started_at: null, completed_at: `2026-12-0${n % 10}T09:00:00Z`, observed_at: "2026-12-07T10:00:00.000Z", reports: tests ? "kept" : "none published", jobs: jobs.map(([name, conclusion]) => ({ id: 1, name, conclusion, started_at: null, completed_at: null, failed_steps: [] })) };
    if (tests) writeFileSync(join(dir, "tests", `${n}-1.json.gz`), gzipSync(JSON.stringify(tests)));
    appendFileSync(join(dir, "runs.ndjson"), `${JSON.stringify(run)}\n`);
  };
  const files = (slow: number, bad: boolean): TestFile[] => [
    { report: "j", file: "slow.test.ts", ms: slow, cases: [{ name: "s", status: "passed", ms: 1 }] },
    { report: "j", file: "bad.test.ts", ms: 6000, cases: [{ name: "b", status: bad ? "failed" : "passed", ms: 1 }] },
  ];
  night(1, "nightly", "a");
  night(2, "nightly", "b", files(1000, true), [["suite", "failure"]]);
  night(3, "nightly", "c", files(2000, false));
  night(4, "nightly", "d", files(15000, true), [["suite", "failure"]]);
  night(5, "nightly", "e", files(16000, true), [["suite", "failure"], ["browser", "failure"]]);
  night(6, "nightly", "f", files(15500, false), [["browser", "failure"]]);
  night(15, "ci", "e", files(1, false)); // the same commit as night 5, in another workflow
  (await warehouse(root))!.close();
  path = warehousePath(root)!;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("only one SELECT is asked: nothing is written, attached or dropped without a word", () => {
  const out = join(root, "copy.db");
  for (const sql of [`vacuum into '${out}'`, `attach database '${path}' as x`, "delete from ci_run", "pragma user_version = 9", "", "explain select 1"]) expect(() => ask(path, sql)).toThrow("one SELECT");
  expect(() => ask(path, "with x as (select 1) delete from ci_run")).toThrow(/readonly/);
  expect(() => ask(path, `select 1; vacuum into '${out}'`)).toThrow("one statement");
  expect(() => ask(path, `/* ; */ select 1 -- fine\n; attach '${path}' as x`)).toThrow("one statement");
  expect(existsSync(out)).toBe(false);
  expect(ask(path, "select ';' || \"run\" as x, 'it''s; $not' y from ci_run where run = 1;")).toEqual({ columns: ["x", "y"], rows: [{ x: ";1", y: "it's; $not" }] });
  expect(() => ask(path, "select nope from ci_run")).toThrow("no such column: nope");
});

test("every parameter must be given, by name; numbers compare as numbers", () => {
  expect(parametersOf("select $a, '$b', $a -- $c")).toEqual(["a"]);
  expect(() => ask(path, "select $n")).toThrow("no value for $n (give n=VALUE)");
  expect(() => ask(path, "select $n", { n: 1, m: 2 })).toThrow("the question has no $m (it takes n)");
  for (const sql of ["select ?", "select @n", "select :n"]) expect(() => ask(path, sql)).toThrow("as $name");
  expect(given(["n=10", "x=1.5", "w=a=b", "v=1e3"])).toEqual({ n: 10, x: 1.5, w: "a=b", v: "1e3" });
  expect(() => given(["n"])).toThrow('"n" is not NAME=VALUE');
  expect(ask(path, "select run from ci_run where run > $n and run < 10", { n: 4 }).rows).toEqual([{ run: 5 }, { run: 6 }]);
});

test("the shipped reports find the spec that keeps failing, the one that got slower, the red job and the flake", () => {
  const nightly = { workflow: "nightly.yml" };
  expect(report("failing-specs", { ...nightly, seconds: 5 })).toEqual([{ file: "bad.test.ts", failed_runs: 3, slowest_s: 6, last_failed: "2026-12-05" }]);
  expect(report("failing-specs", { ...nightly, seconds: 7 })).toEqual([]);
  expect(report("failing-specs", { ...nightly, runs: 3 })).toEqual([]); // only two of the last three nights
  expect(report("slower-specs", nightly)).toEqual([{ file: "slow.test.ts", before_s: 2, now_s: 15 }]);
  expect(report("red-jobs", { ...nightly, times: 2 })).toEqual([{ job: "suite", red_runs: 3, last_red: "2026-12-05" }, { job: "browser", red_runs: 2, last_red: "2026-12-06" }]);
  expect(report("flakes")).toEqual([{ file: "bad.test.ts", test: "b", commits: 1 }]);
  expect(report("failing-gates")).toEqual([]);
});

const notesOn = (workflow: string) => {
  const from = reader(path);
  try {
    return caveats(from, workflow).map((c) => c.says);
  } finally {
    from.close();
  }
};
test("an answer about CI says how old it is, and which runs it cannot see into", () => {
  expect(notesOn("nightly.yml")).toEqual([
    "CI: 6 runs, 2026-12-01 to 2026-12-06, last refreshed 2026-12-07 10:00 UTC",
    "1 of them kept no test results, so a failing test there is not seen",
    "2 failed with every published test passing: a job that failed published no report (hs facts report red-jobs)",
  ]);
  expect(notesOn("deploy.yml")).toEqual(["no runs of deploy.yml are mirrored here: hs facts refresh github deploy.yml"]);
});

test("hs facts report and query answer from the command line; a repository's report is one more", () => {
  expect(hs("facts", "report").out).toContain("nights           runs since a day");
  expect(JSON.parse(hs("facts", "report", "nights", "--json").out)).toMatchObject({ schema: 1, report: "nights", params: { since: "2026-12-05" }, rows: [{ run: 5 }, { run: 6 }, { run: 15 }] });
  const text = hs("facts", "report", "failing-specs", "workflow=nightly.yml", "seconds=5");
  expect(text.code).toBe(0);
  expect(text.out).toContain("  bad.test.ts            3          6  2026-12-05\n  · CI: 6 runs");
  expect(hs("facts", "query", "select count(*) n from ci_job where conclusion = $c", "c=failure").out).toContain("  5");
  const bad = hs("facts", "query", "vacuum into 'x.db'");
  expect([bad.code, bad.err.trim()]).toEqual([2, "hs facts query: a question is one SELECT (it may start with WITH or VALUES)"]);
  expect(hs("facts", "query").code).toBe(2);
  const word = hs("facts", "report", "failing-specs", "seconds=soon");
  expect([word.code, word.err.trim()]).toEqual([2, 'hs facts report: seconds wants a number, not "soon"']);
  const none = hs("facts", "report", "toString");
  expect([none.code, none.err]).toEqual([2, expect.stringContaining('no report "toString": failing-specs')]);
  expect(existsSync(join(root, "x.db"))).toBe(false);
});

test("an agent's tool runs named reports, never a query", async () => {
  const { context } = await import("./commands/kit.ts");
  const { COMMANDS } = await import("./commands/index.ts");
  const { registryTools } = await import("./mcp-registry.ts");
  const tool = registryTools(await context(root), COMMANDS).find((t) => t.name === "facts")!;
  expect(JSON.stringify(await tool.call({ args: ["report", "failing-specs"] }))).toContain("bad.test.ts");
  expect(tool.call({ args: ["query", "select 1"] })).rejects.toThrow("reads only");
});

test("a long answer is cut, and says so; control characters never reach the terminal", () => {
  expect(table({ columns: ["n"], rows: [{ n: 1 }, { n: 2 }, { n: 3 }] }, 2)).toEqual(["  n", "  1", "  2", "  … 1 more (--json has them all)"]);
  expect(table({ columns: ["a"], rows: [{ a: "x\x1b[31m" }] })[1]).toBe("  x [31m");
  expect(table({ columns: ["a"], rows: [] })).toEqual(["no rows"]);
});

test("a question asked while another brings the file up to date waits for it (NS-715)", async () => {
  // Another process holds the file, as an update's commit does, and lets it go a moment later.
  const held = Bun.spawn([process.execPath, "-e", `const { Database } = require("bun:sqlite"); const db = new Database(${JSON.stringify(path)}); db.run("begin exclusive"); console.log("held"); setTimeout(() => { db.run("commit"); db.close(); }, 400);`], { stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  for await (const _ of held.stdout) break;
  expect(ask(path, "select count(*) n from ci_run").rows).toEqual([{ n: 7 }]);
  expect(await held.exited).toBe(0);
});
