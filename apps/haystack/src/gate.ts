// Gates: a named list of requirements over checks, register rules and support
// tasks (docs/ontology.md). A gate passes when every requirement passes.

import type { Handler } from "./capability-run.ts";
import { envelope, judge as verdictOf, judgeTrace, outcomeOf, statusOf, type Envelope, type Trace, type Verdict } from "./evidence.ts";
import { judgeBoundaries, judgeBoundary, judgeLint, judgeMeasure, judgePin, judgePins, judgeRatchet, judgeRatchets } from "./gate-checks.ts";
import { judgeRegister } from "./gate-register.ts";
import { misconfigured, resultOf, rules, unknown, type Judge, type Judged, type RequirementResult } from "./gate-rules.ts";
import { judgeTask } from "./gate-task.ts";
import { gateProgress, keepTimes, readTimes, runOrder, timeOf, timesPath, took } from "./gate-times.ts";
import { entering } from "./observation.ts";
import { drifted } from "./ratchet-verdict.ts";
import { gates, nothingNamed, shapeProblems } from "./requirements.ts";
import type { RunContext } from "./run-context.ts";
import { factsOf } from "./run-facts.ts";
import { verify, watchList, type Verification } from "./verify.ts";

export interface GateResult {
  name: string;
  description?: string;
  passed: boolean;
  requirements: RequirementResult[];
  failures: string[];
  /** The gate's verdicts and the observations they cite (NS-296). */
  evidence: Envelope;
}

/** Who judges a requirement of just these words, and who one of this kind, `KIND: …`. Each answers for itself (NS-977). */
const WHOLE: Record<string, Judge> = { lint: judgeLint, "lint:strict": judgeLint, pins: judgePins, "pins:ran": judgePins, ratchets: judgeRatchets, boundaries: judgeBoundaries };
const KINDS: Record<string, Judge> = { pin: judgePin, ratchet: judgeRatchet, boundary: judgeBoundary, measure: judgeMeasure, register: judgeRegister, repo: judgeTask };

/** Each kind of rule a gate can ask for, as it is written: breakers.test.ts has for each a change under which it fails, so that a new one comes with its own (NS-1152). */
export const ruleKinds = (): string[] => [...Object.keys(WHOLE), ...Object.keys(KINDS).map((k) => `${k}:`), ...rules.map((r) => /^\^(\w+)/.exec(r.match.source)?.[1] ?? r.match.source)];

async function requirement(ctx: RunContext, req: string, gate: string): Promise<Judged> {
  const [head, ...rest] = req.split(":");
  const judge = Object.hasOwn(WHOLE, req) ? WHOLE[req] : Object.hasOwn(KINDS, head!) ? KINDS[head!] : undefined;
  if (judge) return judge({ ctx, req, arg: rest.join(":").trim(), gate, at: new Date().toISOString() });
  // A rule a higher layer owns (cold tests, readiness): registered by handlers.ts, so core never imports upward.
  for (const r of rules) {
    const m = r.match.exec(req);
    if (m) return r.judge(ctx, req, m);
  }
  return misconfigured(nothingNamed(req, {}));
}

/** Runs each requirement (sequential: checks share the cache file and the machine) in `runOrder`; the result lists them as declared. `failFast` overrides the gate's mode (a bisect trial needs only pass or fail). */
export async function runGate(ctx: RunContext, name: string, opts: { failFast?: boolean; /** False for a read that must leave nothing behind: the envelope is not kept (NS-521). */ keep?: boolean; /** The order to run them in, by position, instead of the one recorded times give (a test's). */ order?: number[] } = {}): Promise<GateResult> {
  ctx = entering(ctx);
  const gate = gates(ctx.config)[name];
  if (!gate) throw new Error(`no gate named ${name} (gates: ${Object.keys(gates(ctx.config)).join(", ")})`);
  // A fresh memo for this run (NS-450): support tasks run once in it, and never leak into a later gate.
  ctx = { ...ctx, tasks: new Map(), ...(gate.fresh ? { fresh: true } : {}) };
  const requirements: RequirementResult[] = [];
  const mode = opts.failFast ? "fail-fast" : (gate.mode ?? "collect");
  if (mode !== "collect" && mode !== "fail-fast") throw new Error(`gate ${name}: mode must be "fail-fast" or "collect", not "${mode}"`);
  const progress = gateProgress(name);
  const gateStarted = performance.now();
  const declared = gate.requires ?? [];
  const file = timesPath(ctx.root);
  const times = readTimes(file);
  const timed: Record<string, number> = {};
  const ran = new Map<number, RequirementResult>();
  const trace: Trace = { mode, ran: [] };
  for (const i of opts.order ?? runOrder(declared, times, mode === "fail-fast" ? 40 : 1000)) {
    const req = declared[i]!;
    const ended = progress?.(req.trim());
    const began = performance.now();
    const r = resultOf(req, await requirement(ctx, req.trim(), name));
    ended?.(r);
    Object.assign(timed, timeOf(req, r, performance.now() - began));
    ran.set(i, r);
    trace.ran.push({ position: i, outcome: r.outcome });
    if (mode === "fail-fast" && !r.passed) break;
  }
  // NS-699: judged from the trace, as a replay of it is.
  for (const t of judgeTrace(declared.length, trace).requirements) {
    if (t.blockedBy === undefined) requirements.push(ran.get(t.position)!);
    else {
      const blocker = declared[t.blockedBy]!.trim();
      requirements.push({ ...resultOf(declared[t.position]!, unknown(`blocked by ${blocker}`, "blocked", [], { notRun: true })), blockedBy: blocker });
    }
  }
  // A read times nothing: a task it did not run would be kept as taking no time.
  if (opts.keep !== false) keepTimes(file, timed);
  if (progress) console.error(`gate ${name}: ${requirements.every((r) => r.passed) ? "passes" : "fails"} in ${took(performance.now() - gateStarted)}`);
  const failures = requirements.filter((r) => !r.passed && !r.notRun).flatMap((r) => (r.detail.length ? r.detail.map((d) => `${r.requirement}: ${d}`) : [`${r.requirement}: failed`]));
  // The same words, as verdicts over observations: one per requirement, citing what it read.
  const observations = [...new Map(requirements.flatMap((r) => r.observations ?? []).map((o) => [o.id, o])).values()];
  const verdicts = requirements.map((r): Verdict => ({
    rule: r.requirement,
    ...(r.outcome === "unknown" ? { outcome: r.outcome, causes: r.causes } : { outcome: r.outcome, ...(r.passed ? {} : { causes: r.causes ?? ["product"] }) }),
    ...(r.over ? { over: r.over } : {}),
    evidence: (r.observations ?? []).map((o) => o.id),
    ...(r.witnesses?.length ? { witnesses: r.witnesses } : {}),
    ...(!r.passed && r.failed?.length ? { failed: r.failed } : {}),
    explanation: r.passed ? [] : r.detail.length ? r.detail : ["failed"],
    ...(!r.passed && r.next?.length ? { next: r.next } : {}),
  }));
  const evidence: Envelope = { ...envelope(ctx.revision, observations, verdicts), trace };
  if (opts.keep !== false) (await import("./facts.ts")).keepEvidence(ctx.root, name === "verify" ? "verify" : `gate:${name}`, evidence);
  // Only the verify gate's passing verdict accepts a provider snapshot (facts.ts acceptSnapshot, NS-394); any other gate leaves it.
  if (opts.keep !== false && ctx.config.provider) (await import("./facts.ts")).acceptSnapshot(ctx.root, await factsOf(ctx), name, outcomeOf(verdicts));
  return { name, description: gate.description, passed: outcomeOf(verdicts) === "holds", requirements, failures, evidence };
}

/**
 * The one resolver from config to the verify gate (NS-395): `[gate.verify]` when configured, else the built-in
 * checks (the default gate, DEFAULT_VERIFY in gate.ts, judged under their long-standing names). `hs verify`, its
 * receipts and the kernel's verify op all call this; `run: false` changes how a requirement is observed (judge only,
 * gate.ts), not which are judged. (`--pure` is a different thing: no local state.)
 */
export async function judgeVerify(ctx: RunContext, opts: { run?: boolean } = {}): Promise<{ evidence: Envelope; gate?: GateResult; built?: Verification }> {
  // NS-928: the kernel's verify comes here without the runner's own look at the shape of the file.
  const wrong = shapeProblems(ctx.config).map((p) => `register: ${p.where}: ${p.message}`);
  if (wrong.length) return { evidence: envelope(ctx.revision, [], [verdictOf("register", { n: 0, of: "item" }, [], wrong, [], ["hs lint"])]) };
  if (ctx.config.gate?.verify) {
    const gate = await runGate(opts.run === undefined ? ctx : { ...ctx, run: opts.run }, "verify");
    return { evidence: gate.evidence, gate };
  }
  const built = await verify(ctx);
  return { evidence: built.evidence, built };
}

/** hs run gate and hs run verify, registered by handlers.ts: the runner (execute.ts) is what gates run on, so it does not import this file. */
export const gateHandlers: Record<"gate" | "verify", Handler> = {
  gate: async ({ ctx, req, event, receipt }) => {
    const name = req.inputs?.name;
    if (!name) return receipt("passed", { gates: Object.entries(gates(ctx.config)).map(([n, g]) => ({ name: n, ...g })) });
    if (!gates(ctx.config)[name]) return receipt("refused", { reason: `no gate named ${name}` });
    const said = new Set<string>();
    const g = await runGate({ ...ctx, said }, name);
    for (const n of said) event("notice", n);
    for (const r of g.requirements) event("finding", `${r.notRun ? "–" : r.passed ? "✓" : "✗"} ${r.requirement}${r.notRun ? " (not run)" : ""}${r.detail.length ? `: ${r.detail.join("; ")}` : ""}`, r);
    return receipt(statusOf(g.evidence), { ...g });
  },
  verify: async ({ ctx, event, receipt }) => {
    const said = new Set<string>();
    const j = await judgeVerify({ ...ctx, said });
    if (j.gate) {
      const g = j.gate;
      for (const f of g.failures) event("finding", f);
      // The same watch list the intrinsic verify gives, so needle's orient reads either (attention, notices).
      const watch = await watchList(ctx);
      for (const n of [...said, ...watch.notices]) event("notice", n);
      return receipt(statusOf(g.evidence), { ...g, ...watch });
    }
    const v = j.built!;
    for (const f of v.failures) event("finding", f);
    // A gain not held is a gate that guards less than it seems (NS-290): tests held at 149 while 352 passed.
    for (const d of drifted(v.ratchets)) event("notice", d);
    for (const n of v.notices) event("notice", n);
    return receipt(v.failures.length ? statusOf(v.evidence, "failed") : "passed", { ...v, drifted: drifted(v.ratchets) });
  },
};
