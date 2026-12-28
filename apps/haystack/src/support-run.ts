// A support task as a gate or a ratchet asks for it: once in a run, reused at an unchanged digest. Its pass is kept
// where every run of a task is (capability-run.ts), not here.

import type { Receipt, RunEvent } from "../../../packages/protocol/src/index.ts";
import { resolve } from "./capabilities.ts";
import { gateWords, runTask } from "./capability-run.ts";
import { failedTests, passAlone, type Flake } from "./flakes.ts";
import { record } from "./ledger.ts";
import { passFor } from "./measure.ts";
import { collector, observing } from "./observation.ts";
import type { RunContext, TaskRun } from "./run-context.ts";
import { toolVersion } from "./version.ts";

/**
 * Runs a support task through the capability path, once per `tasks` memo (NS-450): a second request for the same task in the
 * same gate run returns the first's answer instead of running again. A passing task that declares cache_inputs is reused
 * at an unchanged digest (never under --fresh); its output is kept so a ratchet reading it can be answered from the cache.
 * `needOutput` refuses a cached pass that kept none.
 */
export async function supportRun(ctx: RunContext, name: string, gateName: string, needOutput = false): Promise<TaskRun> {
  const memo = (ctx.tasks ??= new Map());
  const earlier = memo.get(name);
  if (earlier) {
    const r = await earlier;
    if (!(needOutput && r.output === undefined)) return { ...r, again: true };
  }
  const task = ctx.config.support![name]!;
  const globs = task.cache_inputs?.length ? task.cache_inputs : undefined;
  const go = async (useCache: boolean): Promise<TaskRun> => {
    const pass = globs ? await passFor(ctx.root, name, task.command, globs, toolVersion().version, task) : undefined;
    // A cached pass at an unchanged digest is an observation a read may use; starting the task is not.
    if (observing(ctx) && !(useCache && pass?.hit && !(needOutput && pass.hit.output === undefined))) collector(ctx, `support task ${name}`, () => undefined);
    if (useCache && pass?.hit && !ctx.fresh && !(needOutput && pass.hit.output === undefined)) {
      // NS-372: a reused pass leaves a receipt too, so `hs support NAME --last` can say the command did not run.
      const at = new Date().toISOString();
      const resolved = resolve(ctx.config, `repo:${name}`);
      record(ctx.root, {
        type: "receipt", run: `gate-${gateName}-${name}-${Date.now().toString(36)}`, status: "passed",
        capability: { name: `repo:${name}`, version: resolved?.version ?? "unknown", source: resolved?.source ?? "unresolved" },
        revision: ctx.revision, runner: ctx.runner, started_at: at, finished_at: at, exit_code: 0,
        outputs: { cached: { at: pass.hit.at, revision: pass.hit.revision }, inputs_digest: pass.digest }, origin: "requested", tool: toolVersion(),
      });
      const report = ctx.reports && task.report !== undefined ? (await import("./spec-report.ts")).keptReport(ctx.root, name, pass.hit) : undefined;
      if (report) ctx.reports!.push(report);
      return { hit: pass.hit, output: pass.hit.output, globs };
    }
    const lines: string[] = [];
    const alone = (file: string, heard: (e: RunEvent) => void = () => {}) => runTask(ctx, gateWords({ run: `gate-${gateName}-${task.alone}-${Date.now().toString(36)}`, capability: `repo:${task.alone}`, args: [file], origin: "requested" }), heard);
    const only = task.alone ? ctx.excuses?.only?.get(name) : undefined;
    if (only?.length) {
      let receipt: Receipt | undefined;
      for (const file of only) {
        receipt = await alone(file, (e) => void (e.kind === "output" && e.message !== undefined && lines.push(e.message)));
        if (receipt.status !== "passed") break;
      }
      return { receipt, output: lines.join("\n"), globs };
    }
    const receipt = await runTask(ctx, { run: `gate-${gateName}-${name}-${Date.now().toString(36)}`, capability: `repo:${name}`, origin: "requested" }, (e) => {
      if (e.kind === "output" && e.message !== undefined) lines.push(e.message);
    });
    const output = lines.join("\n");
    let flakes: Flake[] | undefined;
    if (receipt.status === "failed" && ctx.excuses && task.alone) {
      flakes = await passAlone(ctx.root, name, output, ctx.excuses, async (file) => (await alone(file)).status === "passed");
      if (flakes) ctx.excuses.found.push(...flakes);
      else ctx.excuses.failed?.set(name, [...new Set((failedTests(output) ?? []).map((f) => f.file))]);
    }
    return { receipt, output, globs, ...(flakes ? { flakes } : {}) };
  };
  const run = go(true);
  memo.set(name, run);
  return run;
}
