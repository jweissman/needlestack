import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { firstRuns, land, renderLanding } from "./land.ts";
import { newLane } from "./lanes.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};

const ROWS = "| id | what | state | pri |\n|---|---|---|---|\n| T-1 | first | open | P1 |\n| T-2 | second | open | P1 |\n";

// NS-639: a batch that loosens a baseline, loses an identity and deletes a recent trunk file is told all three in one dry run.
test("NS-639: one dry run names every refusal that is judged before the gate, each with its fix, and keeps its exit codes", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-refusals-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\ncensus = "ratchets/census.json"\n\n[ratchet.passing]\ncommand = "echo 1"\nbaseline = "ratchets/passing.json"\ncompare = "nondecreasing"\n\n[gate.land]\nrequires = ["lint"]\n`);
  mkdirSync(join(root, "ratchets"));
  writeFileSync(join(root, "ratchets/passing.json"), `{ "value": 100 }\n`);
  writeFileSync(join(root, "ratchets/census.json"), `{ "items": ["T-1", "T-2"] }\n`);
  writeFileSync(join(root, "register.md"), ROWS);
  writeFileSync(join(root, "recent.txt"), "x\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  const ctx = { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
  const lane = await newLane(root, "NS-5");
  writeFileSync(join(lane.path, "ratchets/passing.json"), `{ "value": 90 }\n`);
  writeFileSync(join(lane.path, "register.md"), ROWS.replace("| T-2 | second | open | P1 |\n", ""));
  sh(lane.path, "rm", "--quiet", "recent.txt");
  sh(lane.path, "add", ".");
  sh(lane.path, "commit", "--quiet", "-m", "loosen, lose, delete");

  const l = await land(ctx, ["NS-5"], { dryRun: true });
  expect(l.status).toBe("config-refused"); // the first refusal's status, so its exit code, as before
  expect(l.gateRuns).toBe(0);
  expect(l.refusals?.length).toBe(3);
  const text = renderLanding(l);
  expect(text).toContain("--accept-config");
  expect(text).toContain("identities lost");
  expect(text).toContain("T-2");
  expect(text).toContain("recent.txt");
  expect(text).toContain("--allow-reverts WHY");
  expect(text).toContain("was not run");

  // With the flag given for the first, the next refusal is the one that decides.
  const some = await land(ctx, ["NS-5"], { dryRun: true, acceptConfig: true });
  expect(some.refusals?.length).toBe(2);
  expect(some.status).toBe("refused");
  const reverts = await land(ctx, ["NS-5"], { dryRun: true, acceptConfig: true, allowReverts: "cleanup" });
  expect(reverts.refusals?.length).toBe(1);
  expect(reverts.status).toBe("refused"); // the identity census, judged before the reverts guard
});

test("NS-710: a landing says first which of its gate's tasks never passed on the lane, and where to run them", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-first-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[support.test]\ncommand = "test -e in.txt"\ncache_inputs = ["in.txt"]\n\n[support.always]\ncommand = "true"\n\n[gate.land]\nrequires = ["repo:test", "repo:always"]\n`);
  writeFileSync(join(root, "in.txt"), "one\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  const ctx = { root, config: await readHaystackConfig(root) };
  const hs = (cwd: string, ...a: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), ...a], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  // Worktrees share one store of passes with the landing; a lane that is a clone keeps its own.
  const lane = { path: `${root}.lanes/five` };
  sh(root, "worktree", "add", "--quiet", "-b", "five", lane.path);
  expect(hs(root, "lane", "adopt", lane.path).exitCode).toBe(0);
  writeFileSync(join(lane.path, "in.txt"), "two\n");
  sh(lane.path, "commit", "--quiet", "-am", "two");
  // `always` reads undeclared files, so it is never reused and nothing is said of it; a branch with no lane has nowhere to run it.
  expect(await firstRuns(ctx, ["five", "main"])).toEqual([`five: repo:test has no recorded pass on the lane as it stands, so this landing is the first to run it; to know sooner, in ${lane.path}: hs run repo:test`]);
  // The command it names is enough to quiet it.
  expect(hs(lane.path, "run", "repo:test").exitCode).toBe(0);
  expect(await firstRuns(ctx, ["five"])).toEqual([]);
  // And the landing's gate takes that pass: the suite is not run twice for the same files.
  const first = hs(root, "land", "five", "--json");
  expect(first.stderr.toString()).not.toContain("no recorded pass");
  const landed = JSON.parse(first.stdout.toString());
  expect(landed.status).toBe("landed");
  expect(landed.gate.requirements.map((r: { observations: { execution: string }[] }) => r.observations[0]!.execution)).toEqual(["reused", "ran"]);
  const next = await newLane(root, "NS-6");
  writeFileSync(join(next.path, "in.txt"), "three\n");
  sh(next.path, "commit", "--quiet", "-am", "three");
  const second = hs(root, "land", "NS-6");
  expect(second.stderr.toString()).toContain("hs: NS-6: repo:test has no recorded pass on the lane as it stands");
  expect(second.exitCode, second.stdout.toString()).toBe(0);
}, 30_000);
