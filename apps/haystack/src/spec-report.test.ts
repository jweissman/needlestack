// NS-841: a suite that writes a report of its own run proves the pinned specs in it, and hs check runs only those it cannot take from there.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { settle, type SuiteReport, withReport } from "./spec-report.ts";

const CLI = join(import.meta.dir, "cli.ts");
const made: string[] = [];
const temp = () => (made.push(mkdtempSync(join(tmpdir(), "hs-report-"))), made.at(-1)!);
let root: string;
/** Where each spec file says that it was run: outside the repository, so that saying it changes none of its files. */
let log: string;
const write = (at: string, p: string, t: string) => (mkdirSync(dirname(join(at, p)), { recursive: true }), writeFileSync(join(at, p), t));
const repo = (at: string) => {
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one"]]) Bun.spawnSync(["git", ...a], { cwd: at });
};
const hs = (...a: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", COLUMNS: "200", HAYSTACK_OFFLINE: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
/** How often each spec file was loaded since the last look. */
const loads = () => {
  const said = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).sort() : [];
  rmSync(log, { force: true });
  return said;
};
const spec = (name: string, body: string) => `import { appendFileSync } from "node:fs";\nimport { expect, test } from "bun:test";\nappendFileSync(${JSON.stringify(log)}, "${name}\\n");\n${body}`;
const passes = (name: string) => `test("${name}", () => { expect(1).toBe(1); });\n`;
const JUNIT = 'bun test ${HAYSTACK_REPORT:+--reporter=junit --reporter-outfile="$HAYSTACK_REPORT"}';
const config = (command: string, report = 'report = "junit"\n') =>
  `[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n\n[support.test]\ncommand = '${command}'\nshell = true\n${report}permissions = ["repository:read"]\n\n[ratchet.tests]\nfrom = "repo:test"\npattern = '^\\s*(\\d+) pass'\nbaseline = "n.json"\ncompare = "nondecreasing"\n`;

beforeAll(() => {
  root = temp();
  log = join(temp(), "loads");
  write(root, ".haystack", config(JUNIT));
  write(root, "n.json", '{ "value": 1 }\n');
  write(root, "r.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n");
  write(root, "a.md", "# A\n\n## I. House\n\n- `lamp` Lamp\n  - pin: the lamp lights → lamp.test.ts › it lights\n- `bell` Bell\n  - pin: the bell rings → bell.test.ts › it rings\n  - pin: the bell stops → bell.test.ts › it stops\n");
  write(root, "lamp.test.ts", spec("lamp", passes("it lights")));
  write(root, "bell.test.ts", spec("bell", passes("it rings") + passes("it stops")));
  repo(root);
});
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("a pinned spec that the suite just run names as passed is not run again, and without the report it is (NS-841)", () => {
  const good = hs("check");
  expect(good.out).toMatch(/^✓ CHECK[\s\S]*3 of 3 proved[\s\S]*specs +0 run in 0 s · 2 not run: repo:test, run just now, names their tests as passed/);
  expect(good.code).toBe(0);
  expect(loads()).toEqual(["bell", "lamp"]); // once each, inside the suite
  expect(JSON.parse(hs("check", "--json").out)).toMatchObject({ holds: true, specs: { run: 0, reported: { specs: 2, by: ["test"], unread: [] } } });
  loads();
  // --all runs every spec; a part alone runs no suite.
  expect(hs("check", "--all").out).toMatch(/specs +2 run/);
  expect(loads()).toEqual(["bell", "bell", "lamp", "lamp"]);
  expect(hs("check", "lamp").out).toMatch(/specs +1 run/);
  loads();
  write(root, ".haystack", config(JUNIT, ""));
  const before = hs("check");
  write(root, ".haystack", config(JUNIT));
  expect(before.out).toMatch(/3 of 3 proved[\s\S]*specs +2 run/);
  expect(loads()).toEqual(["bell", "bell", "lamp", "lamp"]);
}, 120_000);

test("a promised test the report has as skipped, twice over, failed or not at all has its spec run on its own", () => {
  const bell = (body: string) => {
    write(root, "bell.test.ts", spec("bell", body));
    loads();
    const r = hs("check");
    write(root, "bell.test.ts", spec("bell", passes("it rings") + passes("it stops")));
    expect(loads()).toEqual(["bell", "bell", "lamp"]);
    expect(r.out).toMatch(/specs +(✗ )?1 run.* 1 not run: repo:test/);
    return r;
  };
  expect(bell(`${passes("it rings")}test.skip("it stops", () => {});\n`).out).toMatch(/skipped +\? 1 promise not proved: its test skipped itself here\n +the bell stops/);
  expect(bell(passes("it rings")).out).toMatch(/the bell stops[\s\S]*has no test of this name/);
  expect(bell(passes("it rings") + passes("it stops") + passes("it stops")).code).toBe(0);
  const red = bell(`${passes("it rings")}${passes("it stops")}test("it hums", () => { expect(1).toBe(2); });\n`);
  expect(red.out).toMatch(/bell\.test\.ts failed in a test no promise names\n +› it hums/);
  expect(red.code).toBe(1);
}, 120_000);

test("a task that writes no report, or a changed file, is said, and the specs are run", () => {
  write(root, ".haystack", config("bun test && true"));
  const silent = hs("check");
  expect(silent.out).toMatch(/specs +2 run[\s\S]*report +not taken, so its specs were run or are proved as before\n +repo:test wrote no report/);
  expect(silent.code).toBe(0);
  write(root, ".haystack", config(`${JUNIT} && echo x >> scratch.txt`));
  const moved = hs("check");
  rmSync(join(root, "scratch.txt"), { force: true });
  write(root, ".haystack", config(JUNIT));
  expect(moved.out).toMatch(/specs +2 run[\s\S]*scratch\.txt changed since repo:test began, so its report is not of these files/);
  loads();
}, 120_000);

test("the report is kept with a pass that is kept, and taken when it is: a suite that passed on these files is not run a second time as specs (NS-883)", () => {
  const keeping = (inputs: string) => config(JUNIT).replace("shell = true\n", `shell = true\ncache_inputs = [${inputs}]\n`);
  write(root, ".haystack", keeping('"**", "!.git/**"'));
  loads();
  expect(hs("run", "repo:test").code).toBe(0); // asked for by nobody that reads a report
  expect(loads()).toEqual(["bell", "lamp"]);
  const after = hs("check");
  expect(after.out).toMatch(/^✓ CHECK[\s\S]*3 of 3 proved[\s\S]*specs +0 run in 0 s · 2 not run: repo:test, which passed on these same files \d+s ago, names their tests as passed/);
  expect(loads()).toEqual([]);
  expect(JSON.parse(hs("check", "--json").out).specs.reported).toMatchObject({ specs: 2, by: ["test"], at: expect.stringMatching(/^20/) });
  expect(hs("check", "--all").out).toMatch(/specs +2 run/);
  loads();
  // A spec that changed is run, though the task does not count specs among its inputs and its pass stands.
  write(root, ".haystack", keeping('"r.md"'));
  expect(hs("run", "repo:test").code).toBe(0);
  write(root, "lamp.test.ts", spec("lamp", `${passes("it lights")}// changed\n`));
  loads();
  expect(hs("check").out).toMatch(/3 of 3 proved[\s\S]*specs +1 run in [\d.]+ s · 1 not run: repo:test, which passed/);
  expect(loads()).toEqual(["lamp"]);
  // Without the kept file, as before it was kept; and none is kept of a run whose files changed under it.
  const kept = join(root, ".git/haystack/reports");
  rmSync(kept, { recursive: true });
  expect(hs("check").out).toMatch(/specs +2 run/);
  write(root, ".haystack", keeping('"a.md"').replace(JUNIT, `${JUNIT} && echo x >> scratch.txt`));
  expect(hs("run", "repo:test").code).toBe(0);
  expect(existsSync(kept)).toBe(false);
  rmSync(join(root, "scratch.txt"));
  write(root, "lamp.test.ts", spec("lamp", passes("it lights")));
  write(root, ".haystack", config(JUNIT));
  loads();
}, 120_000);

const XML = (body: string) => `<testsuites><testsuite name="a.test.ts" file="a.test.ts">${body}</testsuite></testsuites>\n`;
const CASE = (name: string, end = "") => `<testcase name="${name}">${end}</testcase>`;

/** What a report of this text proves of a.test.ts, for these names. */
async function told(xml: string | undefined, names: string[], { exitCode = 0, form = "junit", twin = false } = {}) {
  const at = temp();
  write(at, "a.test.ts", "");
  if (twin) write(at, "sub/a.test.ts", "");
  repo(at);
  const into: SuiteReport[] = [];
  let path = "";
  await withReport(at, "test", form, into, async (env) => {
    path = env.HAYSTACK_REPORT!;
    if (xml !== undefined && path) writeFileSync(path, xml);
    return { exitCode };
  });
  expect(path && existsSync(path)).toBeFalsy(); // the file lives for the run alone
  const t = settle(at, into, new Map([["a.test.ts", names]]));
  return { passed: t.passed.has("a.test.ts"), unread: t.unread };
}

test("a name hs reads in a spec and the suite did not have is said, and a spec with a failure is not judged by it (NS-874)", async () => {
  const lamp = spec("lamp", passes("it lights"));
  write(root, "lamp.test.ts", `${lamp}if (process.env.NEVER) { ${passes("it hums")} }\n`);
  try {
    const all = hs("check");
    expect(all.out).toMatch(/names +\? 1 test hs reads in a spec, and the suite had none of that name: a pin on one proves nothing\n +lamp\.test\.ts › it hums/);
    expect(all.code).toBe(0);
    expect(JSON.parse(hs("check", "--json").out).specs.reported.misread).toEqual(["lamp.test.ts › it hums"]);
  } finally {
    write(root, "lamp.test.ts", lamp);
    loads();
  }
  const at = temp();
  write(at, "a.test.ts", 'test("one", () => {}); test("two", () => {});');
  repo(at);
  const into: SuiteReport[] = [];
  await withReport(at, "test", "junit", into, async () => ({ exitCode: 0 }));
  const misread = (end: "passed" | "failed") => settle(at, [{ task: "test", specs: new Map([["a.test.ts", { tests: { one: end } }]]), twice: new Set(), files: into[0]!.files }], new Map()).misread;
  expect([misread("passed"), misread("failed")]).toEqual([["a.test.ts › two"], []]);
}, 60_000);

test("nothing is proved but by a test named once, as passed, in a whole report", async () => {
  const two = XML(CASE("x") + CASE("on oak") + CASE("on ash"));
  expect(await told(two, ["x", "on ${tree}"])).toEqual({ passed: true, unread: [] });
  for (const [xml, names] of [[two, ["y"]], [XML(CASE("x", "<skipped />")), ["x"]], [XML(CASE("x") + CASE("x")), ["x"]], [XML(CASE("x") + CASE("y", '<failure type="E" />')), ["x"]], [XML(`<testsuite name="a">${CASE("b")}</testsuite>${CASE("a b")}`), ["a › b"]]] as const)
    expect((await told(xml, [...names])).passed).toBe(false);
  expect((await told(two, ["x"], { twin: true })).passed).toBe(false); // a suite run in sub names its file a.test.ts too
  for (const [xml, how, why] of [
    [undefined, {}, "repo:test wrote no report"],
    [two.replace("</testsuites>", ""), {}, "repo:test wrote a report that is not a whole junit report of tests"],
    [two, { exitCode: 1 }, "repo:test failed, and its report names no failed test"],
    [two, { form: "tap" }, 'repo:test declares report = "tap", and hs reads "junit" only'],
  ] as const)
    expect(await told(xml, ["x"], how)).toEqual({ passed: false, unread: [why] });
});
