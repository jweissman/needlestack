// NS-659: GitHub's runs, jobs and test results are recorded once, as they were observed, and read from the record. No network here.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, gzipSync } from "node:zlib";
import { caveats, reader } from "./fact-reports.ts";
import { junit, mirrorDir, readRuns, readTests, refreshGithub, unzip } from "./mirror.ts";
import { warehouse, warehousePath } from "./warehouse.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A zip as GitHub makes one: each file deflated, sizes in the central directory only. */
function zip(files: Record<string, string>, claim?: number): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    local.write(name, 30);
    const c = Buffer.alloc(46 + name.length);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(claim ?? Buffer.byteLength(text), 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(at, 42);
    c.write(name, 46);
    parts.push(local, data);
    central.push(c);
    at += local.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// bun's shape: a file's suite, a describe inside it, and a file whose time went to loading, not to its cases.
const XML = `<?xml version="1.0"?><testsuites name="bun test"><testsuite name="test/slow.test.ts" file="test/slow.test.ts" tests="1" time="16.5"><testsuite name="a &gt; b" file="test/slow.test.ts" time="0.001">
<testcase name="says &quot;x &gt; y&quot; &#38; stops" classname="a &gt; b" time="0.001" file="test/slow.test.ts" line="3" /></testsuite></testsuite>
<testsuite name="test/red.test.ts" file="test/red.test.ts" time="2"><testcase name="breaks" classname="" time="1.5" file="test/red.test.ts"><failure type="AssertionError" message="1 > 2" /></testcase><testcase name="later" time="0" file="test/red.test.ts"><skipped /></testcase></testsuite></testsuites>`;

let root: string;
let calls: string[];
let answers: Record<string, unknown>;
const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
const run = (id: number, conclusion = "failure") => ({ id, run_attempt: 1, name: "Nightly", path: ".github/workflows/nightly.yml", event: "schedule", head_branch: "main", head_sha: `sha${id}`, conclusion, created_at: `2026-12-${id}T08:00:00Z`, run_started_at: `2026-12-${id}T08:00:00Z`, updated_at: `2026-12-${id}T09:00:00Z` });
const job = (name: string, conclusion: string) => ({ id: 1, name, conclusion, started_at: "2026-12-20T08:00:00Z", completed_at: "2026-12-20T08:01:00Z", steps: [{ name: "Set up", conclusion: "success" }, { name: "Run tests", conclusion }] });
const fake = async (url: string) => {
  const path = url.replace("https://api.github.com/repos/acme/widgets", "");
  calls.push(path);
  const key = Object.keys(answers).find((k) => path.startsWith(k));
  const a = key && answers[key];
  return a === undefined || a === "" ? new Response("no", { status: 404 }) : a instanceof Buffer ? new Response(new Uint8Array(a)) : new Response(JSON.stringify(a));
};
const refresh = (o: object = {}) => refreshGithub(root, { env: { GITHUB_TOKEN: "t" }, fetch: fake as never, now: new Date("2026-12-21T10:00:00Z"), ...o });
async function rows(sql: string): Promise<any[]> {
  const db = (await warehouse(root))!;
  try {
    return db.query(sql).all();
  } finally {
    db.close();
  }
}

beforeEach(() => {
  calls = [];
  root = mkdtempSync(join(tmpdir(), "hs-mirror-"));
  made.push(root);
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", "https://github.com/acme/widgets.git");
  answers = {
    "/actions/runs?": { workflow_runs: [run(20), run(19)] },
    "/actions/runs/20/attempts/1/jobs": { jobs: [job("suite", "success"), job("browser", "failure")] },
    "/actions/runs/19/attempts/1/jobs": { jobs: [job("suite", "failure")] },
    "/actions/runs/20/artifacts": { artifacts: [{ id: 1, name: "junit-shard-1", expired: false }, { id: 9, name: "screenshots", expired: false }] },
    "/actions/runs/19/artifacts": { artifacts: [{ id: 2, name: "junit-shard-1", expired: true }] },
    "/actions/artifacts/1/zip": zip({ "junit.xml": XML }),
    "/pulls?": [],
    "/issues?": [],
  };
});

test("a report gives each file its own time, not its cases' sum, and each case its status and whole name", () => {
  expect(junit("r", XML)).toEqual([
    { report: "r", file: "test/slow.test.ts", ms: 16500, timed: "suite", cases: [{ name: 'a > b > says "x > y" & stops', status: "passed", ms: 1 }] },
    { report: "r", file: "test/red.test.ts", ms: 2000, timed: "suite", cases: [{ name: "breaks", status: "failed", ms: 1500 }, { name: "later", status: "skipped", ms: 0 }] },
  ]);
  // Another runner's report, with no suite named for the file.
  // bun gives a nested test's groups innermost first; it is named as bun prints it and as a pin names it, outermost first (NS-672).
  const nested = '<testsuites><testsuite name="n.test.ts" file="n.test.ts"><testsuite name="out"><testsuite name="mid"><testcase name="leaf" classname="mid &gt; out" file="n.test.ts" /></testsuite><testcase name="flat" classname="out" file="n.test.ts" /></testsuite><testcase name="top" classname="" file="n.test.ts" /></testsuite></testsuites>';
  expect(junit("r", nested)[0]!.cases.map((c) => c.name)).toEqual(["out > mid > leaf", "out > flat", "top"]);
  expect(junit("r", '<testsuite name="S"><testcase classname="pkg.S" name="a" time="0.5"/><testcase classname="pkg.S" name="b" time="0.25"/></testsuite>')).toMatchObject([{ file: "pkg.S", ms: 750, timed: "cases" }]);
});

test("a time that was not given is never a zero, and what was kept before that was said is not taken for one (NS-737)", async () => {
  const one = (suite: string, time = ' time="6"') => junit("r", `<testsuites><testsuite name="a.ts" file="a.ts"${suite}><testcase name="c" file="a.ts"${time}><failure/></testcase></testsuite></testsuites>`).map((f) => [f.ms, f.timed, f.cases[0]!.ms])[0];
  expect(one("")).toEqual([6000, "cases", 6000]);
  expect(one(' time=""')).toEqual([6000, "cases", 6000]);
  expect(one(' time="0"')).toEqual([0, "suite", 6000]);
  expect(one(' time="5.001"')).toEqual([5001, "suite", 6000]);
  expect(one("", "")).toEqual([null, null, null]);
  // As they were kept until now: a 0 for a time not given, and nothing said of how it was known.
  const old = join(root, "old.json.gz");
  const cases = [{ name: "c", status: "failed", ms: 6000 }];
  writeFileSync(old, gzipSync(JSON.stringify([0, 6000, 7000].map((ms) => ({ report: "r", file: "a.ts", ms, cases })))));
  expect(readTests(old).map((f) => [f.ms, f.timed])).toEqual([[0, undefined], [6000, undefined], [7000, "suite"]]);
});

test("a run tried again keeps the newest report of each name, and says which were made before that try (NS-737)", async () => {
  answers["/actions/runs?"] = { workflow_runs: [{ ...run(20), run_attempt: 2, run_started_at: "2026-12-20T10:00:00Z" }] };
  answers["/actions/runs/20/attempts/2/jobs"] = { jobs: [] };
  const made = (id: number, name: string, created_at: string) => ({ id, name, created_at, expired: false });
  answers["/actions/runs/20/artifacts"] = { artifacts: [made(5, "junit-b", "2026-12-20T10:30:00Z"), made(1, "junit-a", "2026-12-20T08:30:00Z"), made(4, "junit-b", "2026-12-20T08:30:00Z")] };
  answers["/actions/artifacts/5/zip"] = zip({ "junit.xml": '<testsuite name="b.ts" file="b.ts" time="1"><testcase name="c" file="b.ts" time="1"/></testsuite>' });
  expect((await refresh()).ok).toBe(true);
  expect(await rows("select distinct report, earlier from test_file order by report")).toEqual([{ report: "junit-a/junit.xml", earlier: 1 }, { report: "junit-b/junit.xml", earlier: 0 }]);
  expect(calls.some((c) => c.includes("/artifacts/4/"))).toBe(false);
});

test("each look at GitHub is kept, also one that finds nothing new; only a whole one of the runs asked about makes an answer newer (NS-738)", async () => {
  const day = (d: number) => ({ now: new Date(`2026-12-${d}T10:00:00Z`) });
  const said = async (workflow = "%") => {
    (await warehouse(root))!.close();
    const from = reader(warehousePath(root)!);
    try {
      return caveats(from, workflow).map((c) => c.says).filter((l) => /refresh/.test(l)).map((l) => l.replace(/^CI: .*, last/, "last"));
    } finally {
      from.close();
    }
  };
  await refresh(day(21));
  expect(await said()).toEqual(["last refreshed 2026-12-21 10:00 UTC"]);
  await refresh(day(22));
  expect(await said()).toEqual(["last refreshed 2026-12-22 10:00 UTC"]);
  answers["/actions/workflows/nightly.yml/runs"] = answers["/actions/runs?"];
  await refresh({ ...day(23), workflow: "nightly.yml" });
  expect([await said(), await said("nightly.yml")]).toEqual([["last refreshed 2026-12-22 10:00 UTC"], ["last refreshed 2026-12-23 10:00 UTC"]]);
  await refresh({ ...day(24), event: "schedule" }); // only some of the runs
  expect(await said()).toEqual(["last refreshed 2026-12-22 10:00 UTC"]);
  delete answers["/actions/runs?"];
  expect((await refresh(day(25))).ok).toBe(false);
  expect(await said()).toEqual(["last refreshed 2026-12-22 10:00 UTC", "the refresh of 2026-12-25 10:00 UTC did not get all it asked for"]);
  expect(await rows("select workflow, event, asked, listed, added, reaches, whole from ci_poll order by at")).toEqual([
    { workflow: null, event: null, asked: 30, listed: 2, added: 2, reaches: "2026-12-19T08:00:00Z", whole: 1 },
    { workflow: null, event: null, asked: 30, listed: 2, added: 0, reaches: "2026-12-19T08:00:00Z", whole: 1 },
    { workflow: "nightly.yml", event: null, asked: 30, listed: 2, added: 0, reaches: "2026-12-19T08:00:00Z", whole: 1 },
    { workflow: null, event: "schedule", asked: 30, listed: 2, added: 0, reaches: "2026-12-19T08:00:00Z", whole: 1 },
    { workflow: null, event: null, asked: 30, listed: 0, added: 0, reaches: null, whole: 0 },
  ]);
});

test("a zip is read by its directory; one that claims too much or is no zip is refused", () => {
  expect(unzip(zip({ "a.xml": "one", "b/c.xml": "two" })).map((f) => [f.name, f.text()])).toEqual([["a.xml", "one"], ["b/c.xml", "two"]]);
  expect(() => unzip(zip({ "a.xml": "x" }, 4_000_000_000))[0]!.text()).toThrow("larger than hs reads");
  expect(() => unzip(Buffer.from("not a zip at all, only some text"))).toThrow("not a zip");
});

test("a refresh records new runs with their jobs and tests, asks nothing twice, and the warehouse answers from the record", async () => {
  const first = await refresh();
  expect(first).toEqual({ ok: true, lines: ["recorded 2 new runs of 2 looked at from github:acme/widgets", "  1 with test reports expired", "recorded 0 open pull requests from github:acme/widgets", "recorded 0 open issues"] });
  expect(calls.some((c) => c.includes("/artifacts/9/") || c.includes("/artifacts/2/"))).toBe(false);
  calls = [];
  expect((await refresh()).lines[0]).toBe("recorded 0 new runs of 2 looked at from github:acme/widgets");
  expect(calls.filter((c) => /jobs|artifacts/.test(c))).toEqual([]);

  expect(await rows("select run, conclusion, reports, observed_at from ci_run order by run")).toEqual([
    { run: 19, conclusion: "failure", reports: "expired", observed_at: "2026-12-21T10:00:00.000Z" },
    { run: 20, conclusion: "failure", reports: "kept", observed_at: "2026-12-21T10:00:00.000Z" },
  ]);
  expect(await rows("select name, ms, failed_steps from ci_job where conclusion = 'failure' and run = '20-1'")).toEqual([{ name: "browser", ms: 60000, failed_steps: '["Run tests"]' }]);
  const slow = "select f.file, f.ms, f.failed from test_file f join ci_run r on r.key = f.run where f.ms > 1000 order by f.ms desc";
  expect(await rows(slow)).toEqual([{ file: "test/slow.test.ts", ms: 16500, failed: 0 }, { file: "test/red.test.ts", ms: 2000, failed: 1 }]);
  rmSync(warehousePath(root)!);
  expect(await rows(slow)).toHaveLength(2); // rebuilt from the mirror, though GitHub's copy may be gone
  expect(await rows("select count(*) n from test_case")).toEqual([{ n: 3 }]);
});

test("a run whose report cannot be fetched is not recorded, is said, and is asked for again; one that cannot be read is recorded as that", async () => {
  const good = answers["/actions/artifacts/1/zip"];
  answers["/actions/artifacts/1/zip"] = "";
  const r = await refresh();
  expect(r.ok).toBe(false);
  expect(r.lines.join("\n")).toContain("could not record: run 20: GitHub /actions/artifacts/1/zip: 404");
  expect([...readRuns(mirrorDir(root)!).keys()]).toEqual(["19-1"]);
  answers["/actions/artifacts/1/zip"] = good;
  expect((await refresh()).lines[0]).toStartWith("recorded 1 new run of 2");
  answers["/actions/runs?"] = { workflow_runs: [run(18)] };
  answers["/actions/runs/18/attempts/1/jobs"] = { jobs: [] };
  answers["/actions/runs/18/artifacts"] = { artifacts: [{ id: 3, name: "junit", expired: false }] };
  answers["/actions/artifacts/3/zip"] = Buffer.from("this is not a zip archive, whatever its name says");
  expect((await refresh()).ok).toBe(true);
  expect(await rows("select reports from ci_run where run = 18")).toEqual([{ reports: "unreadable" }]);
});

test("the failed tests of a run without a report are read from its failed jobs' logs, and its other results stay unknown (NS-1050)", async () => {
  const log = "2026-12-20T08:00:01.1Z ##[group]test/red.test.ts:\n2026-12-20T08:00:01.2Z (fail) breaks [1.00ms]\n2026-12-20T08:00:01.3Z  0 pass\n2026-12-20T08:00:01.4Z  1 fail\n";
  const send = async (url: string) => (url.endsWith("/actions/jobs/1/logs") ? (calls.push("log"), new Response(log)) : fake(url));
  answers["/actions/runs/19/artifacts"] = { artifacts: [] };
  expect((await refresh({ fetch: send })).lines.slice(0, 2)).toEqual(["recorded 2 new runs of 2 looked at from github:acme/widgets", "  1 with no test report, whose failed tests are read from the log"]);
  expect(calls.filter((c) => c === "log")).toHaveLength(1); // run 20 has its report
  expect(await rows("select r.run, r.reports, f.report, f.file, f.ms, c.name, c.status from ci_run r join test_file f on f.run = r.key join test_case c on c.test_file = f.id where r.run = 19")).toEqual([
    { run: 19, reports: "log", report: "log of suite", file: "test/red.test.ts", ms: null, name: "breaks", status: "failed" },
  ]);
});

test("a log that GitHub fails to give is asked for again; one it no longer has is not (NS-1050)", async () => {
  const send = (status: number) => async (url: string) => (url.endsWith("/logs") ? new Response("no", { status }) : fake(url));
  expect((await refresh({ fetch: send(502) })).lines.join("\n")).toContain("could not record: run 19: GitHub /actions/jobs/1/logs: 502");
  expect((await refresh({ fetch: send(410) })).ok).toBe(true);
  expect(readRuns(mirrorDir(root)!).get("19-1")!.reports).toBe("expired");
});

test("a workflow, an event and a count narrow what is asked; no token asks nothing", async () => {
  answers["/actions/workflows/nightly.yml/runs"] = { workflow_runs: [run(20), run(19)] };
  await refresh({ workflow: "nightly.yml", event: "schedule", runs: 1 });
  expect(calls[0]).toBe("/actions/workflows/nightly.yml/runs?status=completed&event=schedule&per_page=100&page=1");
  expect(readRuns(mirrorDir(root)!).size).toBe(1);
  calls = [];
  expect(await refresh({ env: {} })).toEqual({ ok: false, lines: ["no GITHUB_TOKEN or GH_TOKEN in the environment: nothing recorded"] });
  expect(calls).toEqual([]);
});

test("hs facts refresh takes only github and a sound count, and an agent's tool cannot refresh", async () => {
  writeFileSync(join(root, "r.md"), "| id | what | kind | state |\n|---|---|---|---|\n| A-1 | one | defect | open |\n");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
  const cli = new URL("./cli.ts", import.meta.url).pathname;
  const hs = (...a: string[]) => Bun.spawnSync([process.execPath, cli, "--root", root, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GITHUB_TOKEN: "", GH_TOKEN: "" } });
  expect(hs("facts", "refresh").exitCode).toBe(2);
  expect(hs("facts", "refresh", "gitlab").exitCode).toBe(2);
  expect(hs("facts", "refresh", "github", "--runs", "0").exitCode).toBe(2);
  expect(hs("facts", "refresh", "github").exitCode).toBe(1);
  expect(existsSync(join(mirrorDir(root)!, "runs.ndjson"))).toBe(false);
  expect(hs("facts", "refresh", "github", "a.yml", "b.yml").exitCode).toBe(2);
  // The words as typed reach GitHub's question: the parser is shared by every command, and a flag of another's can eat a value.
  const { booleanFlags } = await import("./commands/registry.ts");
  const { context, options } = await import("./commands/kit.ts");
  const { COMMANDS } = await import("./commands/index.ts");
  const o = options(["facts", "refresh", "github", "nightly.yml", "--event", "schedule", "--runs", "1"], booleanFlags(COMMANDS));
  const [realFetch, token] = [globalThis.fetch, process.env.GITHUB_TOKEN];
  globalThis.fetch = fake as never;
  process.env.GITHUB_TOKEN = "t";
  answers["/actions/workflows/nightly.yml/runs"] = { workflow_runs: [run(20), run(19)] };
  try {
    expect(await COMMANDS.find("facts")!.run({ root, o, json: true, subject: "facts", action: "refresh", name: "github", commands: COMMANDS, context: () => context(root) })).toBe(0);
  } finally {
    globalThis.fetch = realFetch;
    if (token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = token;
  }
  expect(calls[0]).toStartWith("/actions/workflows/nightly.yml/runs?status=completed&event=schedule&");
  expect(readRuns(mirrorDir(root)!).size).toBe(1);
  const { registryTools } = await import("./mcp-registry.ts");
  const tool = registryTools(await context(root), COMMANDS).find((t) => t.name === "facts")!;
  expect(Object.keys(tool.inputSchema.properties as object).sort()).toEqual(["args", "by", "fields", "full", "limit", "order", "where"]);
  expect(await tool.call({ args: ["item"], where: "state = open", by: "kind" })).toMatchObject({ rows: [{ kind: "defect", n: 1 }] });
  expect(JSON.stringify(await tool.call({}))).toContain("ci_run");
  const refused = await tool.call({ args: ["refresh", "github"] }).then((v) => JSON.stringify(v), (e) => `refused: ${e.message}`);
  expect(refused).toMatch(/^refused: /);
});
