// The evidence envelope (NS-296; the review's 1.3 and 3.3). Three things a report used to blur, kept apart:
//
//   execution  did the check run, was a stored result reused (and why that was allowed), or could it not run at all;
//   evidence   what was observed: a value, its sources, the revision and the time it was taken;
//   verdict    what a rule judged of that evidence: holds, fails, or unknown, with its reasons in words.
//
// "Unknown" is not "fails": a ratchet that could not be measured, or a provider that exited, says nothing about the
// claim. A gate still stops on it (hs fails closed), but every report says which it was. Verify and gates build one
// envelope; receipts, stats and the CI comment read it rather than rereading sources. Builders take plain shapes so
// this module imports nothing of hs's.

import type { RunStatus } from "../../../packages/protocol/src/index.ts";

export type Execution = "ran" | "reused" | "error";
export type Outcome = "holds" | "fails" | "unknown";

/**
 * Why a verdict is not "holds" (NS-324): the product is wrong; the check itself broke (it exited without an answer,
 * timed out, or its source is missing); the environment refused it (the sandbox); the evidence is stale; the
 * authority to run it was absent; it was cancelled (a signal); or it never ran because an earlier requirement of a fail-fast gate failed ("blocked", NS-361); or part of the set a verdict is over was not read: a held value with no command to read it (observed beside the ratchets verdict, not in it), a pin whose test never ran, a register a source or provider of which could not be read ("unread" and "never run", NS-392). Only "product" is a finding about the software. "config" (NS-393): the requirement itself is wrong (a typo, a name nothing has), so nothing could be judged.
 */
export type Cause = "product" | "broke" | "refused" | "stale" | "unauthorized" | "cancelled" | "blocked" | "unread" | "never run" | "config";

/** The cause a not-run check's own words give: refused, cancelled, unauthorized, or broke. */
export function causeOf(words: string): Exclude<Cause, "product" | "stale" | "blocked" | "unread" | "never run" | "config"> {
  if (/refused by the sandbox|operation not permitted|\bEPERM\b|\bEACCES\b/i.test(words)) return "refused";
  if (/killed by|\bsignal\b|cancel/i.test(words)) return "cancelled";
  if (/\bgrant\b|not allowed|unauthori[sz]ed|permission denied|refused: /i.test(words)) return "unauthorized";
  return "broke";
}

export interface Observation {
  /** `pin:NAME`, `ratchet:NAME`, `provider:NAME`, `boundary:NAME`, `lint`, `measure:NAME`, `rule:TEXT`. */
  id: string;
  value: unknown;
  /** Files, globs or commands the value came from. */
  sources: string[];
  /** Omitted inside an envelope when it is the envelope's own (see `at`). */
  revision?: string;
  /** Omitted inside an envelope when it is the envelope's own: the reader takes the envelope's. */
  at?: string;
  execution: Execution;
  /** The run whose receipt holds the rest (its output, its times), for a support task (NS-695). Apart from the value: two runs that saw the same thing say the same. */
  receipt?: string;
  /** Why a stored result stood in for running it again. */
  reused?: string;
  /** Why it could not run: the words of the timeout, the exit, the refusal. */
  error?: string;
  /** The class of that failure (set with error). */
  cause?: Cause;
  /** Set on a pin: how its claim was proved (NS-300): reference (declared, never run), runner (a recorded passing run) or provider (vouched). */
  proof?: "reference" | "runner" | "provider";
  /** On a reference pin: the recorded passing run is from another revision (NS-300), so it is not evidence here. */
  stale?: string;
}

/** A test behind a verdict that does not hold: named where it failed, never read back out of the verdict's words (NS-942). */
export interface FailedTest {
  /** The requirement it failed: `pins`, `repo:test`. */
  rule: string;
  spec: string;
  test: string;
  /** The files' revision it failed at. */
  revision: string;
  /** The run it failed in; absent for a pin, which says how its test last ended. */
  run?: string;
  /** The error on one line, where the run said one. */
  why?: string;
}

/**
 * How many things a verdict is over, and what they are (NS-1144): a rule that looked at nothing must not read as one that found nothing wrong. What none of them
 * means is the rule's to say: right for `no open P0`, not known for `pins:ran`.
 */
export interface Over {
  n: number;
  /** One of them: pin, test, item. */
  of: string;
}
export const overWords = ({ n, of }: Over): string => `${n.toLocaleString("en-US")} ${n === 1 ? of : of.endsWith("y") ? `${of.slice(0, -1)}ies` : `${of}s`}`;

export type Verdict = Told & ({ outcome: "holds" | "fails"; /** Each distinct cause when it does not hold: "product" only when the software itself is wrong (NS-324). */ causes?: Cause[] } | { outcome: "unknown"; /** What is unknown says why, always: a check that broke, one never run and a wrong setting are different work (NS-1145). */ causes: Cause[] });

/** A reason that something is not known, and its cause. */
export interface Unknown { why: string; cause: Cause }

interface Told {
  /** The requirement as written: `pins`, `ratchet:tests`, `register: no open P0`, `health >= 70`. */
  rule: string;
  /** The observations it read, by id. */
  evidence: string[];
  /** Not there in one kept by an hs before 0.9.2, nor where nothing could be looked at. */
  over?: Over;
  /** Why, in words; empty when it holds. */
  explanation: string[];
  /** The ids that show it does not hold, when it is a claim about items (NS-695). */
  witnesses?: string[];
  /** The tests that failed, where they are known (NS-942). */
  failed?: FailedTest[];
  /** The smallest commands that would move it: re-run one check, look at one boundary. */
  next?: string[];
}

/** The requirements a gate ran, in the order it ran them, by their place in its list (names may repeat) (NS-699). */
export interface Trace {
  mode: "fail-fast" | "collect";
  ran: { position: number; outcome: Outcome }[];
}

/** What a trace establishes for each declared requirement. A blocked one was not run: unknown, naming the one that stopped the gate. */
export type Traced = { position: number; outcome: Outcome; blockedBy?: number };

/**
 * Judges a gate from its trace alone, running nothing: the same function that judged it when it ran. In fail-fast mode the first requirement that does not
 * hold blocks every one not yet run, so the order decides whether a refusal is a failure or only an unknown.
 */
export function judgeTrace(count: number, trace: Trace): { requirements: Traced[]; outcome: Outcome } {
  const stop = trace.mode === "fail-fast" ? trace.ran.findIndex((s) => s.outcome !== "holds") : -1;
  if (stop >= 0 && stop !== trace.ran.length - 1) throw new Error(`the trace runs on after requirement ${trace.ran[stop]!.position + 1} stopped a fail-fast gate`);
  const ran = new Map(trace.ran.map((s) => [s.position, s.outcome]));
  if (ran.size !== trace.ran.length || [...ran.keys()].some((p) => p < 0 || p >= count)) throw new Error("the trace names a requirement twice, or one the gate does not have");
  const requirements = Array.from({ length: count }, (_, position): Traced => {
    const outcome = ran.get(position);
    if (outcome) return { position, outcome };
    if (stop < 0) throw new Error(`requirement ${position + 1} was not run, and nothing blocked it`);
    return { position, outcome: "unknown", blockedBy: trace.ran[stop]!.position };
  });
  return { requirements, outcome: outcomeOf(requirements) };
}

export interface Envelope {
  schema: 1;
  revision: string;
  created: string;
  /** The worktree's input digest when the envelope was kept (worktree.ts, NS-429); set by keepEvidence. */
  inputs?: string;
  observations: Observation[];
  verdicts: Verdict[];
  /** For a gate: what it ran and in what order, which `judgeTrace` judges again (NS-699). */
  trace?: Trace;
}

/** Fails if any verdict fails; otherwise unknown if any is unknown; otherwise holds. */
export function outcomeOf(verdicts: Pick<Verdict, "outcome">[]): Outcome {
  if (verdicts.some((v) => v.outcome === "fails")) return "fails";
  return verdicts.some((v) => v.outcome === "unknown") ? "unknown" : "holds";
}

/** The words a receipt, a process, a CI line and the kernel use for one outcome (NS-393). */
export interface OutcomeRow {
  /** The receipt's status: "unknown" is never written as "failed". */
  status: "passed" | "failed" | "unknown";
  /** The process exit code: only a hold is 0; unknown fails closed, as 1. */
  exit: number;
  /** The CI tally's word for it. */
  ci: "holds" | "fails" | "unknown" | "misconfigured" | "not run";
  /** The kernel's answer. */
  kernel: Outcome;
}

/**
 * The one table, Outcome x Cause -> receipt status, exit code, CI word and kernel answer. Every projection reads it;
 * none chooses its own words. The cause only refines the CI word (a misconfigured requirement is not "unknown"
 * in the sense of "could not be measured"; a blocked one was not run); status, exit and kernel follow the outcome.
 */
export const OUTCOME_TABLE: Record<Outcome, Pick<OutcomeRow, "status" | "exit" | "kernel">> = {
  holds: { status: "passed", exit: 0, kernel: "holds" },
  fails: { status: "failed", exit: 1, kernel: "fails" },
  unknown: { status: "unknown", exit: 1, kernel: "unknown" },
};

export function outcomeRow(outcome: Outcome, causes: readonly Cause[] = []): OutcomeRow {
  const ci = outcome !== "unknown" ? outcome : causes.includes("config") ? "misconfigured" : causes.includes("blocked") ? "not run" : "unknown";
  return { ...OUTCOME_TABLE[outcome], ci };
}

/** The exit code of a receipt status (the table's, by status): a hold is 0, everything else 1. */
export const exitOfStatus = (status: string): number => (status === OUTCOME_TABLE.holds.status ? OUTCOME_TABLE.holds.exit : 1);

/** Every reason a verdict gives, in order: what verify and gates print as failures. */
export const reasons = (e: Pick<Envelope, "verdicts">): string[] => e.verdicts.flatMap((v) => v.explanation);

/** Counts for a one-line report: verdicts by outcome, and observations reused or not run. */
export function tally(e: Envelope): { holds: number; fails: number; unknown: number; notRun: number; misconfigured: number; observations: number; reused: number; errors: number } {
  const n = (o: Outcome) => e.verdicts.filter((v) => v.outcome === o).length;
  return {
    holds: n("holds"),
    fails: n("fails"),
    unknown: n("unknown"),
    // Of the unknown, those that never ran: blocked by an earlier failure in a fail-fast gate.
    notRun: e.verdicts.filter((v) => v.causes?.includes("blocked")).length,
    // Of the unknown, those whose requirement is itself wrong (cause config, NS-393).
    misconfigured: e.verdicts.filter((v) => v.causes?.includes("config")).length,
    observations: e.observations.length,
    reused: e.observations.filter((o) => o.execution === "reused").length,
    errors: e.observations.filter((o) => o.execution === "error").length,
  };
}

/** What a receipt keeps: each verdict's rule and outcome, and the tally. Never the observations' values. */
export const digestOf = (e: Envelope) => ({
  outcome: outcomeOf(e.verdicts),
  // A requirement a fail-fast gate never ran keeps that word and its blocker, so a later reader can say "not run", not "unknown" (NS-368).
  verdicts: e.verdicts.map((v) => ({ rule: v.rule, outcome: v.outcome, ...(v.causes?.includes("blocked") ? { notRun: true, why: v.explanation[0] } : {}) })),
  ...tally(e),
});

/** The verdict counts as words. Not-run is its own count, apart from unknown (could not tell) and never a pass or a fail. */
export const verdictWords = (t: { holds: number; fails: number; unknown: number; notRun?: number; misconfigured?: number }, noun = ""): string => {
  const n = t.notRun ?? 0;
  const c = t.misconfigured ?? 0;
  return `${t.holds}${noun} hold · ${t.fails} fail · ${t.unknown - n - c} unknown${c ? ` · ${c} ${outcomeRow("unknown", ["config"]).ci}` : ""}${n ? ` · ${n} ${outcomeRow("unknown", ["blocked"]).ci}` : ""}`;
};

/** An envelope; an observation taken at its revision and time leaves those to it, so a receipt stays small. */
export const envelope = (revision: string, observations: Observation[], verdicts: Verdict[], created = new Date().toISOString()): Envelope => ({
  schema: 1,
  revision,
  created,
  observations: observations.map(({ revision: r, at, ...o }) => ({ ...o, ...(r !== revision ? { revision: r } : {}), ...(at !== created ? { at } : {}) })),
  verdicts,
});

/** An observation's revision and time, read through its envelope. */
export const when = (e: Envelope, o: Observation) => ({ revision: o.revision ?? e.revision, at: o.at ?? e.created });

/** A verdict over observations: fails when any reason is a failure, unknown when the only reasons are not-run. */
export function judge(rule: string, over: Over, observations: Observation[], fails: string[], unknown: Unknown[] = [], next: string[] = []): Verdict {
  const causes = [...new Set<Cause>([...(fails.length ? (["product"] as const) : []), ...observations.flatMap((o) => (o.cause ? [o.cause] : [])), ...unknown.map((u) => u.cause)])];
  const told = {
    over,
    evidence: observations.map((o) => o.id),
    explanation: [...fails, ...unknown.map((u) => u.why)],
  };
  if (!fails.length && !unknown.length) return { rule, outcome: "holds", ...told };
  return { rule, outcome: fails.length ? "fails" : "unknown", ...told, causes, ...(next.length ? { next: [...new Set(next)].slice(0, 5) } : {}) };
}

/** The next commands across verdicts that do not hold, without repeats. */
export const nextSteps = (e: Pick<Envelope, "verdicts">): string[] => [...new Set(e.verdicts.flatMap((v) => v.next ?? []))];

// Observations from what core already returns.

interface PinShape {
  name: string;
  holds: boolean;
  detail?: string[];
  cached?: boolean;
  reused?: string;
  error?: string;
  sources?: string[];
  proof?: "reference" | "runner" | "provider";
  stale?: string;
}

export function pinObservation(p: PinShape, revision: string, at: string): Observation {
  return {
    id: `pin:${p.name}`,
    value: p.holds,
    sources: p.sources ?? [],
    revision,
    at,
    execution: p.error ? "error" : p.cached ? "reused" : "ran",
    ...(p.cached && !p.error ? { reused: p.reused ?? "its declared inputs are unchanged" } : {}),
    ...(p.error ? { error: p.error, cause: causeOf(p.error) } : {}),
    ...(p.proof ? { proof: p.proof } : {}),
    ...(p.stale ? { stale: p.stale } : {}),
  };
}

interface RatchetShape {
  name: string;
  status: string;
  reading?: number;
  baseline?: number;
  detail?: string;
  cached?: boolean;
  reused?: string;
  sources?: string[];
  /** Left to run in the background (NS-932): nothing broke. */
  later?: true;
}

/** Why a ratchet has no reading. */
export const unmeasured = (r: Pick<RatchetShape, "detail" | "later">): Cause => (r.later ? "never run" : causeOf(r.detail || "could not be measured"));

export function ratchetObservation(r: RatchetShape, revision: string, at: string): Observation {
  const error = r.status === "error" ? r.detail || "could not be measured" : undefined;
  return {
    id: `ratchet:${r.name}`,
    value: { reading: r.reading, baseline: r.baseline, status: r.status },
    sources: r.sources ?? [],
    revision,
    at,
    execution: error ? "error" : r.cached ? "reused" : "ran",
    ...(r.cached && !error ? { reused: r.reused ?? "its declared inputs are unchanged" } : {}),
    ...(error ? { error, cause: unmeasured(r) } : {}),
    // A held value with no command that reads it was seen, never read today: its cause says so (NS-392).
    ...(r.status === "observed" ? { cause: "unread" as const } : {}),
  };
}

interface ProviderShape {
  provider: string;
  revision: string;
  at: string;
  faults: string[];
  pins: unknown[];
  items?: unknown[];
  capabilities?: unknown[];
}

/** A fault that means the provider did not run (exited, timed out, refused), as against one it ran and was wrong. */
export const notRun = (fault: string) => / exited -?\d+| timed out|was refused by the sandbox/.test(fault);

export function providerObservation(p: ProviderShape, sources: string[], reused: string | undefined): Observation {
  const error = p.faults.find(notRun);
  return {
    id: `provider:${p.provider}`,
    value: { items: p.items?.length ?? 0, pins: p.pins.length, capabilities: p.capabilities?.length ?? 0, faults: p.faults.length },
    sources,
    revision: p.revision,
    at: p.at,
    execution: error ? "error" : reused ? "reused" : "ran",
    ...(reused && !error ? { reused: `the revision is the same, and ${reused}` } : {}),
    ...(error ? { error, cause: causeOf(error) } : {}),
  };
}

/** The receipt status of an envelope's outcome, from the one outcome table (evidence.ts, NS-393). `floor`: a status to keep when the envelope holds but the run still failed. */
export function statusOf(e: Envelope, floor?: RunStatus): RunStatus {
  const status = outcomeRow(outcomeOf(e.verdicts), e.verdicts.flatMap((v) => v.causes ?? [])).status;
  return status === "passed" && floor ? floor : status;
}
