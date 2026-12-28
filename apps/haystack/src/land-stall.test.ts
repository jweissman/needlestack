import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { renderLanding } from "./landing-record.ts";
import { stalledMachine } from "./land-judge.ts";
import { newLane } from "./lanes.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe", stdin: "ignore" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

const timeouts = (n: number) => Array.from({ length: n }, (_, i) => [`repo:test: (fail) t${i} [5001.00ms]`, `repo:test:   ^ this test timed out after 5000ms.`]).flat();

describe("stalledMachine (NS-623)", () => {
  test("several failures that are all timeouts are a stall; one, or a timeout beside a real failure, is not", () => {
    expect(stalledMachine(timeouts(4))).toBe(true);
    expect(stalledMachine(timeouts(4).slice(0, -1))).toBe(true); // the tail cut the last timeout line off
    expect(stalledMachine(timeouts(1))).toBe(false);
    expect(stalledMachine([...timeouts(2), "repo:test: (fail) real [3.00ms]", "repo:test: expected 1", ...timeouts(2)])).toBe(false);
    expect(stalledMachine([])).toBe(false);
  });
});

async function stallRepo(script: string): Promise<{ ctx: RunContext; marker: string }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-stall-")));
  const marker = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-stall-mark-"))), "ran");
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, "stall.sh"), script.replaceAll("MARK", marker));
  writeFileSync(join(root, ".haystack"), `[support.test]\ncommand = "sh stall.sh"\npermissions = ["repository:read"]\n\n[gate.land]\nrequires = ["repo:test"]\n`);
  writeFileSync(join(root, "a.txt"), "one\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  return { ctx: { root, config: await readHaystackConfig(root), runner: "test", revision: "test" }, marker };
}

async function laneFor(ctx: RunContext) {
  const lane = await newLane(ctx.root, "NS-7");
  writeFileSync(join(lane.path, "b.txt"), "two\n");
  sh(lane.path, "add", ".");
  sh(lane.path, "commit", "--quiet", "-m", "b too");
}

const STALL = `for i in 1 2 3; do echo "(fail) t$i [5001.00ms]"; echo "  ^ this test timed out after 5000ms."; done; exit 1`;

describe("hs land on a stalled machine (NS-623)", () => {
  test("a gate whose every test timed out runs once more, says so, and lands when the second run passes", async () => {
    const { ctx, marker } = await stallRepo(`if [ -f MARK ]; then exit 0; fi; touch MARK; ${STALL}\n`);
    await laneFor(ctx);
    const l = await land(ctx, ["NS-7"], { dryRun: true });
    expect(existsSync(marker)).toBe(true);
    expect(l.status).toBe("dry-run");
    expect(l.stalled?.length).toBe(1);
    expect(renderLanding(l)).toContain("the machine stalled");
  });

  test("a gate that times out twice still fails, after exactly one retry", async () => {
    const { ctx, marker } = await stallRepo(`echo run >> MARK; ${STALL}\n`);
    await laneFor(ctx);
    const l = await land(ctx, ["NS-7"], { dryRun: true });
    expect(l.status).toBe("gate-failed");
    expect(l.stalled?.length).toBe(2); // the batch's gate, and trunk's alone (NS-601): each retried once, never twice
    expect((await Bun.file(marker).text()).trim().split("\n").length).toBe(4);
  });

  test("a real failure is not retried", async () => {
    const { ctx, marker } = await stallRepo(`echo run >> MARK; echo "(fail) real [3.00ms]"; exit 1\n`);
    await laneFor(ctx);
    const l = await land(ctx, ["NS-7"], { dryRun: true });
    expect(l.status).toBe("gate-failed");
    expect(l.stalled).toBeUndefined();
    expect((await Bun.file(marker).text()).trim().split("\n").length).toBe(2); // batch, then trunk alone (NS-601); never a retry
  });
});
