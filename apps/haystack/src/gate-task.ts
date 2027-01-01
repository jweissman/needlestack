// Judges `repo:TASK`: the support task ran, was answered from its kept pass, or was not run, and what is known then.

import { commandText } from "../../../packages/protocol/src/index.ts";
import type { Observation, Over } from "./evidence.ts";
import { misconfigured, unknown, type Judge, type Judged } from "./gate-rules.ts";
import { observing } from "./observation.ts";
import { putOff } from "./ratchets.ts";
import { nothingNamed } from "./requirements.ts";
import type { TaskRun } from "./run-context.ts";
import { supportRun } from "./support-run.ts";

export const judgeTask: Judge = async ({ ctx, req, arg, gate, at }) => {
  const task = ctx.config.support?.[arg];
  if (!task) return misconfigured(nothingNamed(req, { support: Object.keys(ctx.config.support ?? {}) }));
  // A judge-only run (run: false) observes nothing by running and reads no recorded observation: unknown, naming the command that would observe it, never dropped (NS-395).
  if (observing(ctx)) return unknown(`not observed: this run only judges, it does not run commands, and finds no recorded observation; \`hs run ${req}\` (${task.command}) would observe it`, "never run", [`hs run ${req}`]);
  if (await putOff(ctx, arg, false)) return unknown("not known yet: it has not passed on these files", "never run", ["hs verify"], { notRun: true });
  // NS-441: a task that declares cache_inputs reuses a passing result at the same digest, never under --fresh.
  // NS-450: one run per task per gate, whoever asks first (a ratchet that reads its output shares it).
  const t = await supportRun(ctx, arg, gate);
  const seen = (execution: Observation["execution"], value: unknown, more: Partial<Observation> = {}): Observation[] => [
    { id: req, value: value as Observation["value"], sources: [commandText(task.command), ...(t.globs ?? [])], revision: ctx.revision, at, execution, ...more },
  ];
  return ended(t, req, ctx.revision, seen, () => commandText(ctx.config.support![task.alone!]!.command));
};

type Seen = (execution: Observation["execution"], value: unknown, more?: Partial<Observation>) => Observation[];

/** What a task's run, or its kept pass, says of the requirement. */
function ended(t: TaskRun, req: string, revision: string, seen: Seen, alone: () => string): Judged {
  const next = [`hs run ${req}`];
  const tests = t.hit?.tests ?? (t.receipt?.outputs as { tests?: number } | undefined)?.tests;
  const over: Over = tests === undefined ? { n: 1, of: "command" } : { n: tests, of: "test" };
  if (t.hit || !t.receipt) {
    const why = t.hit ? `cached (digest ${t.hit.digest}, at ${t.hit.revision})` : "";
    return { outcome: "holds", over, detail: [], observations: seen("reused", why, { reused: why }), next: [`hs run ${req} --fresh`] };
  }
  const r = t.receipt;
  // NS-695: a task that ran is an observation too: what ran, and how it ended.
  const how = { status: r.status, ...(r.exit_code === undefined ? {} : { exit_code: r.exit_code }) };
  // A refused support task never ran: the authority was absent, not the product wrong (NS-324).
  if (r.status === "refused") return { outcome: "unknown", detail: [String((r.outputs as { reason?: string }).reason ?? "refused")], causes: ["unauthorized"], observations: seen("error", how, { receipt: r.run, error: "refused", cause: "unauthorized" }) };
  if (r.status === "passed") return { outcome: "holds", over, detail: [], next, observations: t.again ? seen("reused", "run earlier in this gate", { reused: "its run earlier in this gate" }) : seen("ran", how, { receipt: r.run }) };
  // NS-656: only a landing excuses, and it says which tests and at what load.
  if (t.flakes) return { outcome: "holds", over, detail: [], next, observations: seen("ran", `${t.flakes.length} failed in the suite and passed alone: ${t.flakes.map((f) => `${f.file} › ${f.test}`).join(", ")}`).map((o) => ({ ...o, sources: [o.sources[0]!, alone()] })) };
  // A failed test run keeps its (fail) lines and their error blocks (NS-389), then the last lines: a flaky failure can be told from a real one.
  // NS-601: the last stderr lines say why (npm prints its banner on stdout and the real error on stderr); stdout's tail only when stderr said nothing.
  const { tail = [], fails = [], stderr = [], failed = [] } = r.outputs as { tail?: string[]; fails?: string[]; stderr?: string[]; failed?: { spec: string; test: string; why?: string }[] };
  const said = (stderr.some((l) => l.trim()) ? stderr : tail).filter((l) => l.trim());
  return {
    outcome: "fails",
    detail: [...fails, ...said.slice(-5).filter((l) => !fails.includes(l))],
    ...(failed.length ? { failed: failed.map((f) => ({ rule: req, ...f, revision, run: r.run })) } : {}),
    next,
    observations: seen("ran", how, { receipt: r.run }),
  };
}
