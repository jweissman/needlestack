import { expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { failedInLog, failedTests } from "./flakes.ts";
import { configChange } from "./land-loosening.ts";
import { land } from "./land.ts";
import { renderLanding } from "./landing-record.ts";
import { newLane } from "./lanes.ts";
import { warehouse } from "./warehouse.ts";

// A landing is some 50 git commands, and a test here may make several: 20 s was too few on a loaded machine, with nothing hung.
setDefaultTimeout(60_000);

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe", stdin: "ignore" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}

test("NS-656: a run's failed tests are named with their files, or not at all", () => {
  const run = "x/a.test.ts:\n(pass) fine\n(fail) d > slow one [5.00ms]\nerror: no\n\nx/b.spec.ts:\n(fail) other\n\n 4 pass\n 2 fail\n";
  expect(failedTests(run)).toEqual([{ file: "x/a.test.ts", test: "d > slow one", why: "error: no" }, { file: "x/b.spec.ts", test: "other" }]);
  // What bun writes in a GitHub Actions run (NS-848).
  const grouped = `::group::x/a.test.ts:\nerror: no\n\nExpected: 2\nReceived: 1\n\n::error file=x/a.test.ts,line=2,col=32,title=error: no::Expected: 2%0AReceived: 1\n(fail) d > slow one [4.7ms]\n\n::endgroup::\n\n 0 pass\n 1 fail\n`;
  expect(failedTests(grouped)).toEqual([{ file: "x/a.test.ts", test: "d > slow one", why: "error: no · Expected: 2 · Received: 1" }]);
  expect(failedTests("(fail) no file\n 1 fail\n")).toBeUndefined();
  expect(failedTests(run.replace("2 fail", "3 fail"))).toBeUndefined(); // one it could not name
  expect(failedTests(`${run} 1 error\n`)).toBeUndefined(); // an error outside any test
  expect(failedTests("x/a.test.ts:\n 3 pass\n 0 fail\n")).toBeUndefined();
});

/** A job's log as GitHub gives it: two runs, and under "N tests failed:" each failure again, after the last file's header. */
const LOG = [
  "##[group]x/a.test.ts:", "(pass) fine [1.00ms]", "##[endgroup]", " 1 pass", " 0 fail", "Ran 1 test across 1 file. [2.00s]",
  "##[group]x/b.test.ts:", "\x1b[31merror\x1b[0m: no", "(fail) d > breaks [5.00ms]", "##[endgroup]", "##[group]x/c.test.ts:", "(pass) well", "##[endgroup]", "",
  "1 tests failed:", "(fail) d > breaks [5.00ms]", "", " 1 pass", " 1 fail", " 4 expect() calls", "Ran 2 tests across 2 files. [3.00s]",
].map((l) => `2026-12-30T15:14:55.5125890Z ${l}`).join("\n");

test("NS-1050: a job's log names each failed test once, under its own file, and a run that cannot be told names none", () => {
  expect(failedInLog(LOG)).toEqual([{ file: "x/b.test.ts", test: "d > breaks" }]);
  const other = LOG.replaceAll("b.test", "e.test").replaceAll("breaks", "falls");
  expect(failedInLog(`${LOG}\n${other}`).map((f) => f.file)).toEqual(["x/b.test.ts", "x/e.test.ts"]);
  expect(failedInLog(`${LOG.replace(" 1 fail", " 2 fail")}\n${other}`).map((f) => f.file)).toEqual(["x/e.test.ts"]);
  expect(failedInLog("npm ERR! nothing of a test\n")).toEqual([]);
});

test("NS-723: a failed test carries the error, what was expected and received, and where, on one line", () => {
  // As bun 1.4 prints it, from the run that failed on NS-717.
  const run = `apps/x/check.test.ts:
error: not this one, its test passed
(pass) fine [1.00ms]
191 |   expect(here.timings.provider_ms).toBe(1);
192 |   expect(here.timings.total_ms).toBeGreaterThanOrEqual(here.timings.provider_ms);
                                      ^
error: expect(received).toBeGreaterThanOrEqual(expected)

Expected: >= 118
Received: 117

      at <anonymous> (/w/apps/x/check.test.ts:192:33)
(fail) the parts add up [285.48ms]
(fail) says nothing [1.00ms]

 1 pass
 2 fail
`;
  expect(failedTests(run)).toEqual([
    { file: "apps/x/check.test.ts", test: "the parts add up", why: "error: expect(received).toBeGreaterThanOrEqual(expected) · Expected: >= 118 · Received: 117 · at check.test.ts:192" },
    { file: "apps/x/check.test.ts", test: "says nothing" },
  ]);
  // From a real parallel run: a diff in place of Expected and Received, and a file's last error printed after its (fail) line.
  const diff = `a.test.ts:
3 | test("wrong a", () => expect({ a: 1 }).toEqual({ a: 2 }));
error: expect(received).toEqual(expected)

  {
-   "a": 2,
+   "a": 1,
  }

- Expected  - 1
+ Received  + 1

      at <anonymous> (/w/a.test.ts:3:69)
(fail) wrong a [21.31ms]
(fail) contains [0.03ms]
error: expect(received).toContain(expected)

Expected to contain: "bell"
Received: "the lamp"


b.test.ts:
(pass) fine

 1 pass
 2 fail
`;
  expect(failedTests(diff)!.map((f) => f.why)).toEqual([
    'error: expect(received).toEqual(expected) · - "a": 2, · + "a": 1, · at a.test.ts:3',
    'error: expect(received).toContain(expected) · Expected to contain: "bell" · Received: "the lamp"',
  ]);
  expect(failedTests(run.replace("Received: 117", `Received: ${"x".repeat(9000)}`))![0]!.why!.length).toBe(400);
});

/** A repository whose suite fails t.test.ts; the run alone does what `alone` says. */
async function repo(alone: string, files = ["t.test.ts"], alonePart = `alone = "file"\n`): Promise<RunContext> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-flake-")));
  sh(root, "init", "--quiet", "-b", "main");
  for (const f of files) writeFileSync(join(root, f), "\n");
  writeFileSync(join(root, "suite.sh"), `${files.map((f) => `echo "${f}:"; echo "error: too late"; echo "(fail) late [9.00ms]"`).join("\n")}\necho " 9 pass"; echo " ${files.length} fail"; exit 1\n`);
  writeFileSync(join(root, "alone.sh"), `${alone}\n`);
  writeFileSync(join(root, "tests.json"), `{"value":${9 + files.length}}\n`);
  writeFileSync(
    join(root, ".haystack"),
    `[support.test]\ncommand = "sh suite.sh"\npermissions = ["repository:read"]\n${alonePart}\n[support.file]\ncommand = 'sh alone.sh "$@"'\npermissions = ["repository:read"]\n\n[ratchet.tests]\nfrom = "repo:test"\npattern = '(\\d+) pass'\nbaseline = "tests.json"\ncompare = "nondecreasing"\n\n[gate.land]\nrequires = ["repo:test", "ratchets"]\n`,
  );
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  return { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
}

async function lane(ctx: RunContext, file: string) {
  const l = await newLane(ctx.root, "NS-7");
  writeFileSync(join(l.path, file), "changed\n");
  sh(l.path, "add", ".");
  sh(l.path, "commit", "--quiet", "-m", "b too");
}

test("NS-656: a landing runs a failed test file once alone; one that passes is a flake with its load, not a failure", async () => {
  const ctx = await repo(`[ "$1" = t.test.ts ]`);
  await lane(ctx, "b.txt");
  const l = await land(ctx, ["NS-7"]);
  expect(l.status).toBe("landed"); // the ratchet on passing tests holds too: the excused test counts
  expect(l.gateRuns).toBe(1);
  expect(l.flakes).toEqual([{ task: "test", file: "t.test.ts", test: "late", load: expect.any(Number), why: "error: too late" }]);
  expect(renderLanding(l)).toContain("flake: t.test.ts › late failed in repo:test at a load of ");
  expect(renderLanding(l)).toContain("error: too late");
  using db = (await warehouse(ctx.root))!;
  expect(db.query("select file, test, load, why from landing_flake").all()).toEqual([{ file: "t.test.ts", test: "late", load: l.flakes![0]!.load, why: "error: too late" }]);
});

test("NS-656: the failure stands when the file fails alone, the batch changed it, too many failed, or no task runs one", async () => {
  const cases: [RunContext, string][] = [
    [await repo("exit 1"), "b.txt"],
    [await repo("exit 0"), "t.test.ts"],
    [await repo("exit 0", ["a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts"]), "b.txt"],
    [await repo("exit 0", ["t.test.ts"], ""), "b.txt"],
  ];
  for (const [ctx, file] of cases) {
    await lane(ctx, file);
    const l = await land(ctx, ["NS-7"], { dryRun: true });
    expect(l.status).toBe("gate-failed");
  }
});

test("NS-656: changing the task that may excuse a failure is a change to the landing gate", async () => {
  const { config } = await repo("exit 0");
  const looser = { ...config, support: { ...config.support, file: { ...config.support!.file!, command: "true" } } };
  expect(configChange(config, looser).loosened).toEqual(["repo:test (file)"]);
});

test("NS-682: a lane that fails alone is compared with trunk on its failed files, not on the whole gate", async () => {
  const said: string[] = [];
  const err = spyOn(console, "error").mockImplementation((...a) => void said.push(a.join(" ")));
  try {
    // Fails alone on trunk too: the lane is not to blame.
    const broken = await repo("exit 1");
    await lane(broken, "b.txt");
    expect((await land(broken, ["NS-7"], { dryRun: true })).trunkGate?.passed).toBe(false);
    expect(said.filter((l) => l.startsWith("asking main@"))).toEqual([expect.stringMatching(/only what the lane failed: repo:test \(t\.test\.ts\)$/)]);
    // Passes alone on trunk: the lane broke it, though the suite whole would have failed there.
    const blamed = await repo("[ ! -f b.txt ]");
    await lane(blamed, "b.txt");
    const l = await land(blamed, ["NS-7"], { dryRun: true });
    expect(l.trunkGate).toBeUndefined();
    expect(l.status).toBe("gate-failed");
    // A failed file trunk does not have is the lane's own: trunk is asked nothing.
    said.length = 0;
    const fresh = await repo("exit 1");
    writeFileSync(join(fresh.root, "suite.sh"), `[ -f n.test.ts ] || exit 0\necho n.test.ts:; echo "(fail) new"; echo " 9 pass"; echo " 1 fail"; exit 1\n`);
    sh(fresh.root, "commit", "--quiet", "-am", "suite");
    await lane(fresh, "n.test.ts");
    expect((await land(fresh, ["NS-7"], { dryRun: true })).trunkGate).toBeUndefined();
    expect(said.filter((l) => /^(asking|gating) main@/.test(l))).toEqual([]);
  } finally {
    err.mockRestore();
  }
});
