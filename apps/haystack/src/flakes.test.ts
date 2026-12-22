import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./execute.ts";
import { failedTests } from "./flakes.ts";
import { configChange, land, renderLanding } from "./land.ts";
import { newLane } from "./lanes.ts";
import { warehouse } from "./warehouse.ts";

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
  expect(failedTests(run)).toEqual([{ file: "x/a.test.ts", test: "d > slow one" }, { file: "x/b.spec.ts", test: "other" }]);
  expect(failedTests("(fail) no file\n 1 fail\n")).toBeUndefined();
  expect(failedTests(run.replace("2 fail", "3 fail"))).toBeUndefined(); // one it could not name
  expect(failedTests(`${run} 1 error\n`)).toBeUndefined(); // an error outside any test
  expect(failedTests("x/a.test.ts:\n 3 pass\n 0 fail\n")).toBeUndefined();
});

/** A repository whose suite fails t.test.ts; the run alone does what `alone` says. */
async function repo(alone: string, files = ["t.test.ts"], alonePart = `alone = "file"\n`): Promise<RunContext> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-flake-")));
  sh(root, "init", "--quiet", "-b", "main");
  for (const f of files) writeFileSync(join(root, f), "\n");
  writeFileSync(join(root, "suite.sh"), `${files.map((f) => `echo "${f}:"; echo "(fail) late [9.00ms]"`).join("\n")}\necho " 9 pass"; echo " ${files.length} fail"; exit 1\n`);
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
  sh(l.path, "commit", "--quiet", "-m", "b");
}

test("NS-656: a landing runs a failed test file once alone; one that passes is a flake with its load, not a failure", async () => {
  const ctx = await repo(`[ "$1" = t.test.ts ]`);
  await lane(ctx, "b.txt");
  const l = await land(ctx, ["NS-7"]);
  expect(l.status).toBe("landed"); // the ratchet on passing tests holds too: the excused test counts
  expect(l.gateRuns).toBe(1);
  expect(l.flakes).toEqual([{ task: "test", file: "t.test.ts", test: "late", load: expect.any(Number) }]);
  expect(renderLanding(l)).toContain("flake: t.test.ts › late failed in repo:test at a load of ");
  using db = (await warehouse(ctx.root))!;
  expect(db.query("select file, test, load from landing_flake").all()).toEqual([{ file: "t.test.ts", test: "late", load: l.flakes![0]!.load }]);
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
