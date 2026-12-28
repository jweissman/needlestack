// Gates: a named list of requirements over checks, register rules and support
// tasks (docs/ontology.md). A gate passes when every requirement passes.

import { stateIn } from "./effective.ts";
import { commandText } from "../../../packages/protocol/src/index.ts";
import { boundariesVerdict } from "./boundary-verdict.ts";
import { checkPins } from "./pin-checks.ts";
import { registerObservation, lintObservation, providerObservations } from "./read-observations.ts";
import { factsOf, lintFacts } from "./run-facts.ts";
import { measureRatchets, providedRatchets, putOff } from "./ratchets.ts";
import { supportRun } from "./support-run.ts";
import { pinsVerdict } from "./pin-verdict.ts";
import { ratchetsVerdict, drifted } from "./ratchet-verdict.ts";
import { takeMeasures } from "./measures.ts";
import { verify, watchList, type Verification } from "./verify.ts";
import type { Handler } from "./capability-run.ts";
import type { RunContext } from "./run-context.ts";
import { envelope, judgeTrace, judge as verdictOf, outcomeOf, statusOf, type Cause, type Envelope, type FailedTest, type Observation, type Outcome, type Trace } from "./evidence.ts";
import { type Item } from "./register.ts";
import { isPure } from "./state.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { entering, observing } from "./observation.ts";
import { commonDirOf } from "./gitmemo.ts";

import { DEFAULT_VERIFY, gateProblems, gates, mapUnread, nearest, parseRegisterRule, registerNames, registerShape, requirementProblem, resolveRegisterRule, shapeProblems, type Declared, type RegisterRule } from "./requirements.ts";
export { DEFAULT_VERIFY, gateProblems, gates, nearest, requirementProblem, type Declared };

export interface RequirementResult {
  requirement: string;
  passed: boolean;
  detail: string[];
  /** Holds, fails, or unknown (could not run): a gate passes only when every one holds (evidence.ts). */
  outcome?: Outcome;
  /** What it read; a rule that reports none is judged on its words alone. */
  observations?: Observation[];
  /** Why it does not hold, and the smallest next commands (NS-324). */
  causes?: Cause[];
  next?: string[];
  /** The items that show it does not hold (NS-695). */
  witnesses?: string[];
  /** The tests that failed, where they are known (NS-942). */
  failed?: FailedTest[];
  /** Fail-fast: never run, because this earlier requirement did not hold ("blocked by REQ"). Never a pass. */
  notRun?: boolean;
  blockedBy?: string;
}

export interface GateResult {
  name: string;
  description?: string;
  passed: boolean;
  requirements: RequirementResult[];
  failures: string[];
  /** The gate's verdicts and the observations they cite (NS-296). */
  evidence: Envelope;
}

const OPS: Record<string, (a: number, b: number) => boolean> = {
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
};

/** What a landing will spend on the release gate's bounds (NS-762), by the times their commands took before. */
const BOUNDS_MS = 1000;

/**
 * NS-762: the `measure:` bounds of [gate.release] that the tree at `ctx.root` does not hold, one line each, so that a landing says so hours before the
 * release refuses. A warning's words, never a verdict. Looked at only where it is cheap, by what hs knows: a reading already taken at this revision
 * (`seen`), else a command whose recorded time fits what is left of the budget. A measure never timed, or dear, is not looked at and not mentioned.
 * A bound the land gate holds too is that gate's to say.
 */
export async function crossedBounds(ctx: RunContext, held: string[], seen: (name: string) => number | undefined, timed: (name: string) => number | undefined): Promise<string[]> {
  const bounds = (ctx.config.gate?.release?.requires ?? []).flatMap((r) => {
    const m = r.trim().match(/^measure:\s*(\S+)\s*(<=|>=|==|<|>)\s*(-?\d+(?:\.\d+)?)$/);
    return m && ctx.config.measure?.[m[1]!] && !held.includes(r) ? [{ req: r.trim(), name: m[1]!, op: m[2]!, bound: Number(m[3]) }] : [];
  });
  const said = new Map<string, string>();
  const say = (b: (typeof bounds)[number], value: number) => {
    if (!OPS[b.op]!(value, b.bound)) said.set(b.req, `the release would refuse this: ${b.name} is ${value}${ctx.config.measure![b.name]!.unit ? ` ${ctx.config.measure![b.name]!.unit}` : ""}, and [gate.release] requires ${b.req}`);
  };
  let left = BOUNDS_MS;
  // Cheapest first, so one slow measure does not use up what several quick ones need.
  for (const b of [...bounds].sort((a, z) => (timed(a.name) ?? Infinity) - (timed(z.name) ?? Infinity))) {
    let value = seen(b.name);
    const ms = timed(b.name);
    if (value === undefined && ms !== undefined && ms <= left) {
      left -= ms;
      // Given the budget and a little more: one that has grown slow is cut off, and its new time keeps it out of the next landing.
      const config = { ...ctx.config, measure: { [b.name]: { ...ctx.config.measure![b.name]!, timeout: BOUNDS_MS / 500 } } };
      value = (await takeMeasures({ ...ctx, config }, b.name))[0]?.value;
    }
    if (value !== undefined) say(b, value);
  }
  return bounds.flatMap((b) => said.get(b.req) ?? []);
}

/**
 * `no open P0|P1|<kind> [in <capability>]` over the register's items; returns the offenders. A capability covers what is under it, and an
 * [atlas] alias is the capability it stands for.
 */
export function registerRule(rule: string | RegisterRule, items: Item[], aliases: Record<string, string> = {}): Item[] {
  const r = typeof rule === "string" ? parseRegisterRule(rule) : rule;
  if (!r?.what) throw new Error(`unknown register rule "${String(rule)}" (no open P0|P1|<kind> [in <capability>])`);
  const { what, capability } = r;
  const byPri = /^P\d$/i.test(what);
  const real = (c: string) => aliases[c] ?? c;
  const under = (c: string, of: string) => c === of || c.startsWith(`${of}/`);
  return items.filter(
    (i) =>
      i.state !== "closed" &&
      // Initiatives are the frame work moves in, not work: a priority rule never counts them.
      (byPri ? i.kind !== "initiative" && i.pri.toLowerCase() === what.toLowerCase() : i.kind === what) &&
      (!capability || (!!i.capability && (under(i.capability, capability) || under(real(i.capability), real(capability))))),
  );
}

/** A gate requirement a higher layer owns: `cold >= 0.8`, `health >= 70` (handlers.ts registers them, NS-308). */
export interface Rule {
  match: RegExp;
  judge: (ctx: RunContext, req: string, m: RegExpExecArray) => Promise<Omit<RequirementResult, "requirement">>;
}

const rules: Rule[] = [];

export function rule(r: Rule): void {
  rules.push(r);
  registerShape(r.match);
}


/** A requirement that cannot be judged because it is misconfigured: unknown, cause config (NS-393). */
const misconfigured = (problem: string): Omit<RequirementResult, "requirement"> => ({ passed: false, detail: [problem], outcome: "unknown", causes: ["config"], next: ["hs lint"] });

const EMPTY: Declared = { pin: [], ratchet: [], measure: [], boundary: [], support: [] };

async function requirement(ctx: RunContext, req: string, gateName: string): Promise<Omit<RequirementResult, "requirement">> {
  const [head, ...rest] = req.split(":");
  const arg = rest.join(":").trim();
  const at = new Date().toISOString();
  if (req === "lint" || req === "lint:strict") {
    // lint:strict: a warning fails too (NS-497), as `hs lint --strict` does.
    const r = await lintFacts(ctx);
    const facts = await factsOf(ctx);
    const failing = req === "lint:strict" ? [...r.errors, ...r.warnings] : r.errors;
    return { passed: !failing.length, detail: failing.map((i) => `${i.where}: ${i.message}`), observations: [lintObservation(ctx, r, at), ...providerObservations(facts, ctx.config)], next: [req === "lint:strict" ? "hs lint --strict" : "hs lint"] };
  }
  if (req === "pins" || req === "pins:ran" || head === "pin") {
    const glob = head === "pin" ? new Bun.Glob(arg) : undefined;
    const pins = (await checkPins(ctx)).filter((p) => !glob || glob.match(p.name));
    if (glob && !pins.length) return misconfigured(requirementProblem(req, { ...EMPTY, pin: (await checkPins(ctx)).map((p) => p.name) }) ?? `no pin matches ${arg}`);
    const { observations, verdict } = pinsVerdict(req, pins, ctx.revision, at, "", req === "pins:ran");
    return { ...("failed" in verdict ? { failed: verdict.failed } : {}), passed: verdict.outcome === "holds", detail: verdict.explanation, outcome: verdict.outcome, observations, causes: verdict.causes, next: verdict.next };
  }
  if (req === "ratchets" || head === "ratchet") {
    // One ratchet, or a glob over their names, as pins take one ("ratchet: *_haystack": an app's own, NS-342).
    const names = head === "ratchet" ? Object.keys(ctx.config.ratchet ?? {}).filter((n) => n === arg || new Bun.Glob(arg).match(n)) : undefined;
    // A provider's numeric ratchets are `PROVIDER/NAME` (NS-333); one it should give and does not is an error, not "no match".
    const provided = head === "ratchet" ? await providedRatchets(ctx, arg) : [];
    if (names && !names.length && !provided.length)
      return misconfigured(requirementProblem(req, { ...EMPTY, ratchet: Object.keys(ctx.config.ratchet ?? {}), provider: Object.keys(ctx.config.provider ?? {}) }) ?? `no ratchet matches ${arg}`);
    const readings = [...provided];
    for (const n of head === "ratchet" ? names! : [undefined]) readings.push(...(await measureRatchets(ctx, n))); // in turn: checks share the cache and the machine
    const { observations, verdict } = ratchetsVerdict(req, readings, ctx.config, ctx.revision, at);
    return { passed: verdict.outcome === "holds", detail: verdict.explanation, outcome: verdict.outcome, observations, causes: verdict.causes, next: verdict.next };
  }
  if (req === "boundaries" || head === "boundary") {
    if (head === "boundary" && !ctx.config.boundary?.[arg]) return misconfigured(requirementProblem(req, { ...EMPTY, boundary: Object.keys(ctx.config.boundary ?? {}) })!);
    const { observations, verdict } = await boundariesVerdict(ctx, req, at, "", head === "boundary" ? arg : undefined);
    return { passed: verdict.outcome === "holds", detail: verdict.explanation, outcome: verdict.outcome, observations, causes: verdict.causes, next: verdict.next };
  }
  if (head === "measure") {
    const m = arg.match(/^(\S+)\s*(<=|>=|==|<|>)\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return misconfigured(`cannot read "${req}" (measure:NAME OP N, OP one of <, <=, >, >=, ==)`);
    const [, name, op, bound] = m as unknown as [string, string, string, string];
    if (!ctx.config.measure?.[name]) return misconfigured(requirementProblem(req, { ...EMPTY, measure: Object.keys(ctx.config.measure ?? {}) })!);
    const [r] = await takeMeasures(ctx, name);
    const m0 = ctx.config.measure[name]!;
    const seen: Observation = { id: `measure:${name}`, value: r?.value, sources: [commandText(m0.command), ...(m0.inputs ?? [])], revision: ctx.revision, at, execution: r?.value === undefined ? "error" : r.cached ? "reused" : "ran", ...(r?.cached ? { reused: r.reused ?? "its declared inputs are unchanged" } : {}), ...(r?.value === undefined ? { error: r?.error ?? "no reading" } : {}) };
    if (r?.value === undefined) return { passed: false, detail: [`${name} could not be measured (${r?.error})`], outcome: "unknown", observations: [seen], causes: [observing(ctx) ? "never run" : "broke"], next: [`hs measure ${name}`] };
    const passed = OPS[op]!(r.value, Number(bound));
    return { passed, detail: [`${name} = ${r.value}${r.unit ? ` ${r.unit}` : ""}`], observations: [seen] };
  }
  if (head === "register") {
    const facts = await factsOf(ctx);
    const { items, faults, partial } = facts.register;
    // NS-695: whichever way it goes, the verdict cites the register it was judged over.
    const observations = [registerObservation(ctx, facts, at)];
    try {
      // NS-756: the goal's own rule: nothing left of what the mission took on.
      const names = registerNames(ctx.config, items, facts.atlas, mapUnread(ctx.root, ctx.config, facts.atlas));
      const resolved = resolveRegisterRule(arg, names, !!ctx.inScope);
      // A rule that reads as a mission's scope where there is none cannot be judged whatever the register holds.
      const scoped = (resolved.rule ?? parseRegisterRule(arg))?.scope === true;
      if (scoped && !ctx.inScope) return misconfigured(`"register: ${arg}" judges a mission's scope: name it among a mission's targets`);
      const picked = scoped ? await ctx.inScope!(items) : [];
      if (scoped && !picked.length) return { passed: false, detail: ["the mission's scope has no items, so nothing of it is shown to be closed"], outcome: "unknown", causes: ["unread"], next: ["hs mission scope"], observations };
      // A held item still counts: putting work on hold is not a way past a gate. The line says it is held.
      const state = stateIn(items);
      const rule = resolved.rule ?? parseRegisterRule(arg);
      if (!rule) return misconfigured(`unknown register rule "${arg}" (no open P0|P1|<kind> [in <capability>])`);
      const bad = rule.scope && !rule.what ? picked.filter((i) => i.state !== "closed") : registerRule(rule, rule.scope ? picked : items, ctx.config.atlas?.aliases);
      // A source committed before and unreadable now: the absence is not known, whatever lint requires (NS-421). Items found are still failures.
      if (!bad.length && partial.length) return { passed: false, detail: [`the register is partial, so "${arg}" cannot be claimed: ${partial.map((p) => `${p.source} is ${p.why}; restore it (${p.restore})`).join("; ")}`], outcome: "unknown", causes: ["unread"], next: partial.map((p) => p.restore), observations };
      // Over a register hs could not wholly read, "none open" is not known (NS-392): unknown, naming the fault. Open items found are still failures.
      if (!bad.length && faults.length) return { passed: false, detail: [`the register was not wholly read, so "${arg}" cannot be claimed: ${faults[0]}${faults.length > 1 ? ` (and ${faults.length - 1} more)` : ""}`], outcome: "unknown", causes: ["unread"], next: ["hs lint"], observations };
      // NS-945: nothing found under a name nothing has is no absence.
      if (!bad.length && resolved.problem !== undefined) return { passed: false, detail: [`"register: ${arg}": ${resolved.problem}`], outcome: "unknown", causes: [resolved.cause], next: ["hs lint"], observations };
      return { passed: !bad.length, detail: bad.map((i) => `${i.id} ${i.pri} ${i.kind} ${state(i)}: ${i.what}`), observations, ...(bad.length ? { witnesses: bad.map((i) => i.id) } : {}) };
    } catch (e) {
      return misconfigured((e as Error).message);
    }
  }
  // A rule a higher layer owns (cold tests, readiness): registered by handlers.ts, so core never imports upward.
  for (const r of rules) {
    const m = r.match.exec(req);
    if (m) return r.judge(ctx, req, m);
  }
  if (head === "repo") {
    if (!ctx.config.support?.[arg]) return misconfigured(requirementProblem(req, { ...EMPTY, support: Object.keys(ctx.config.support ?? {}) })!);
    // A judge-only run (run: false) observes nothing by running and reads no recorded observation: unknown, naming the command that would observe it, never dropped (NS-395).
    if (observing(ctx)) return { passed: false, detail: [`not observed: this run only judges, it does not run commands, and finds no recorded observation; \`hs run ${req}\` (${ctx.config.support[arg]!.command}) would observe it`], outcome: "unknown", causes: ["never run"], next: [`hs run ${req}`] };
    // NS-441: a task that declares cache_inputs reuses a passing result at the same digest, never under --fresh.
    // NS-450: one run per task per gate, whoever asks first (a ratchet that reads its output shares it).
    const task = ctx.config.support[arg]!;
    if (await putOff(ctx, arg, false)) return { passed: false, notRun: true, detail: ["not known yet: it has not passed on these files"], outcome: "unknown", causes: ["never run"], next: ["hs verify"] };
    const t = await supportRun(ctx, arg, gateName);
    if (t.hit || !t.receipt) {
      const why = t.hit ? `cached (digest ${t.hit.digest}, at ${t.hit.revision})` : "";
      return { passed: true, detail: [], observations: [{ id: req, value: why, sources: [commandText(task.command), ...(t.globs ?? [])], revision: ctx.revision, at, execution: "reused", reused: why }], next: [`hs run ${req} --fresh`] };
    }
    const r = t.receipt;
    // NS-695: a task that ran is an observation too: what ran, and how it ended.
    const ranIt = (execution: "ran" | "error", more: Partial<Observation> = {}): Observation[] => [{ id: req, value: { status: r.status, ...(r.exit_code === undefined ? {} : { exit_code: r.exit_code }) }, receipt: r.run, sources: [commandText(task.command), ...(t.globs ?? [])], revision: ctx.revision, at, execution, ...more }];
    // A refused support task never ran: the authority was absent, not the product wrong (NS-324).
    if (r.status === "refused") return { passed: false, detail: [String((r.outputs as { reason?: string }).reason ?? "refused")], outcome: "unknown", causes: ["unauthorized"], observations: ranIt("error", { error: "refused", cause: "unauthorized" }) };
    if (r.status === "passed") return { passed: true, detail: [], next: [`hs run ${req}`], observations: ranIt("ran"), ...(t.again ? { observations: [{ id: req, value: "run earlier in this gate", sources: [commandText(task.command)], revision: ctx.revision, at, execution: "reused" as const, reused: "its run earlier in this gate" }] } : {}) };
    // NS-656: only a landing excuses, and it says which tests and at what load.
    if (t.flakes) return { passed: true, detail: [], observations: [{ id: req, value: `${t.flakes.length} failed in the suite and passed alone: ${t.flakes.map((f) => `${f.file} › ${f.test}`).join(", ")}`, sources: [commandText(task.command), commandText(ctx.config.support[task.alone!]!.command)], revision: ctx.revision, at, execution: "ran" }], next: [`hs run ${req}`] };
    // A failed test run keeps its (fail) lines and their error blocks (NS-389), then the last lines: a flaky failure can be told from a real one.
    // NS-601: the last stderr lines say why (npm prints its banner on stdout and the real error on stderr); stdout's tail only when stderr said nothing.
    const { tail = [], fails = [], stderr = [], failed = [] } = r.outputs as { tail?: string[]; fails?: string[]; stderr?: string[]; failed?: { spec: string; test: string; why?: string }[] };
    const said = (stderr.some((l) => l.trim()) ? stderr : tail).filter((l) => l.trim());
    return { passed: false, detail: [...fails, ...said.slice(-5).filter((l) => !fails.includes(l))], ...(failed.length ? { failed: failed.map((f) => ({ rule: req, ...f, revision: ctx.revision, run: r.run })) } : {}), next: [`hs run ${req}`], observations: ranIt("ran") };
  }
  return misconfigured(requirementProblem(req, EMPTY) ?? `unknown requirement "${req}"`);
}

/** Minutes and seconds, for a progress line. */
const took = (ms: number) => (ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`);

/**
 * A gate that runs long says what it is doing (NS-518): when hs landing run or hs land turns it on in this process
 * (showGateProgress), or HAYSTACK_PROGRESS is set by whoever runs hs, one line on stderr as each requirement starts and
 * one as it ends, with its time. stdout and the receipt are unchanged. It is a switch in this process, never an
 * environment variable hs sets: the land gate's test suite inherited one and every spawned hs --json printed progress.
 */
let progressOn = false;
export function showGateProgress(on = true): void {
  progressOn = on;
}
export function gateProgress(gate: string): ((req: string) => (r: { passed: boolean; notRun?: boolean; observations?: Observation[] }) => void) | undefined {
  if (!progressOn && !process.env.HAYSTACK_PROGRESS) return undefined;
  const at = () => new Date().toTimeString().slice(0, 8);
  return (req) => {
    const started = performance.now();
    console.error(`${at()} gate ${gate} · ${req} …`);
    return (r) => {
      // What was not run now says whose pass it is: "0.0s" read as if nothing had been checked (NS-789).
      const reused = r.observations?.find((o) => o.id === req && o.execution === "reused")?.reused;
      console.error(`${at()} gate ${gate} · ${r.notRun ? "–" : r.passed ? "✓" : "✗"} ${req} ${reused ?? took(performance.now() - started)}`);
    };
  };
}

/** Where this clone times its support tasks: the shared git dir's haystack/durations.json, so a linked worktree (a landing's) reads what the main one recorded. */
function timesPath(root: string): string | undefined {
  if (isPure()) return undefined;
  // NS-596: read from .git's files (gitmemo), not a `git rev-parse` process; the same directory git names.
  const common = commonDirOf(root);
  return common ? join(common, "haystack", "durations.json") : undefined;
}

const TIMES = "gate:";
function readTimes(file: string | undefined): Record<string, number> {
  try {
    return file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/**
 * The order a gate runs its requirements in (NS-525): built-ins first (lint, pins, ratchets, boundaries, register rules, ...),
 * then `repo:TASK` shortest recorded time first. Times within 1 s tie and keep declared order; a task with no record ties with
 * everything, so a first run keeps declared order. Fail-fast gates pass a 40 ms `tie`: stopping early is the point, so a task
 * clearly cheaper by record goes first. Returns indexes into `reqs`.
 */
export function runOrder(reqs: string[], times: Record<string, number>, tie = 1000): number[] {
  const isTask = (r: string) => r.trim().startsWith("repo:");
  const order = reqs.map((_, i) => i).filter((i) => !isTask(reqs[i]!));
  const rest = reqs.map((_, i) => i).filter((i) => isTask(reqs[i]!));
  const t = (i: number) => times[`${TIMES}${reqs[i]!.trim()}`];
  while (rest.length) {
    // The first declared task that no other is known to beat by more than a second.
    const at = rest.findIndex((c) => !rest.some((o) => t(c) !== undefined && t(o) !== undefined && t(c)! - t(o)! > tie));
    order.push(...rest.splice(at < 0 ? 0 : at, 1));
  }
  return order;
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
    const r = await requirement(ctx, req.trim(), name);
    ended?.(r);
    // A task that really ran leaves its time for the next gate's ordering; one answered from a cache says nothing about its cost.
    if (req.trim().startsWith("repo:") && !r.notRun && !r.observations?.some((o) => o.execution === "reused")) timed[`${TIMES}${req.trim()}`] = Math.round(performance.now() - began);
    const outcome = r.outcome ?? (r.passed ? "holds" : "fails");
    ran.set(i, { requirement: req, ...r, outcome });
    trace.ran.push({ position: i, outcome });
    if (mode === "fail-fast" && outcome !== "holds") break;
  }
  // NS-699: judged from the trace, as a replay of it is.
  for (const t of judgeTrace(declared.length, trace).requirements) {
    if (t.blockedBy === undefined) requirements.push(ran.get(t.position)!);
    else {
      const blocker = declared[t.blockedBy]!.trim();
      requirements.push({ requirement: declared[t.position]!, passed: false, detail: [`blocked by ${blocker}`], outcome: "unknown", causes: ["blocked"], notRun: true, blockedBy: blocker });
    }
  }
  // A read times nothing: a task it did not run would be kept as taking no time.
  if (opts.keep !== false && file && Object.keys(timed).length) {
    try {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, `${JSON.stringify({ ...readTimes(file), ...timed })}\n`);
    } catch {
      // a timing that cannot be kept is not worth failing a gate for
    }
  }
  if (progress) console.error(`gate ${name}: ${requirements.every((r) => r.passed) ? "passes" : "fails"} in ${took(performance.now() - gateStarted)}`);
  const failures = requirements.filter((r) => !r.passed && !r.notRun).flatMap((r) => (r.detail.length ? r.detail.map((d) => `${r.requirement}: ${d}`) : [`${r.requirement}: failed`]));
  // The same words, as verdicts over observations: one per requirement, citing what it read.
  const observations = [...new Map(requirements.flatMap((r) => r.observations ?? []).map((o) => [o.id, o])).values()];
  const verdicts = requirements.map((r) => ({
    rule: r.requirement,
    outcome: r.outcome!,
    evidence: (r.observations ?? []).map((o) => o.id),
    ...(r.witnesses?.length ? { witnesses: r.witnesses } : {}),
    ...(!r.passed && r.failed?.length ? { failed: r.failed } : {}),
    explanation: r.passed ? [] : r.detail.length ? r.detail : ["failed"],
    ...(r.passed ? {} : { causes: r.causes ?? (r.outcome === "fails" ? (["product"] as Cause[]) : ["broke" as Cause]), ...(r.next?.length ? { next: r.next } : {}) }),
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
  if (wrong.length) return { evidence: envelope(ctx.revision, [], [verdictOf("register", [], wrong, [], ["hs lint"])]) };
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
