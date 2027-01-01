// A ratchet's reading as it was judged: the one judgment, its words and the verdict over a set. Nothing here reads or runs.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { judge as verdictOf, outcomeOf as envelopeOutcome, ratchetObservation, unmeasured, type Outcome } from "./evidence.ts";

/** observed: a held number hs reads but has no reading for (a source without a command, NS-209). */
export type RatchetStatus = "held" | "improved" | "regressed" | "unbaselined" | "error" | "observed";

export interface RatchetResult {
  name: string;
  status: RatchetStatus;
  compare: string;
  reading?: number;
  baseline?: number;
  description?: string;
  detail?: string;
  cached?: boolean;
  /** With `cached`: why the kept result could stand in for a run (NS-298). */
  reused?: string;
  /** A nonincreasing ratchet at zero: nothing it counts may exist, so any reading above zero fails. */
  existence?: boolean;
  /** The baseline file is gone but was committed (NS-390): the short sha that last had it. Never held, never re-adopted by --update. */
  lost?: string;
  /** NS-927: the committed baseline is not there and never was: judged against nothing, so an error, and --update may make it. */
  absent?: true;
  /** NS-927: said beside a judged reading that it is one to look at: its command exited above 1. */
  note?: string;
  /** A numeric ratchet a provider supplies (NS-333): the provider, and the file and line its held value lives in. */
  provider?: string;
  file?: string;
  line?: number;
  /** NS-472: a ratchet read from a support task that failed: the task, and the (fail) lines it kept (NS-389), so a regression names what broke. */
  failed?: { task: string; fails: string[]; /** What went wrong in each, "" where bun did not say (NS-1062). */ why?: string[] };
  /** Not measured: the task it is read from was not started (NS-836). The reading is the last one, of other files. */
  stale?: true;
  /** It is being measured, or is about to be, by a run in the background (NS-932). */
  later?: true;
}

export function judge(compare: string, reading: number, baseline: number | undefined): RatchetStatus {
  if (baseline === undefined) return "unbaselined";
  if (reading === baseline) return "held";
  const down = compare.includes("nonincreasing");
  const better = down ? reading < baseline : reading > baseline;
  return better ? "improved" : "regressed";
}

/** One reading against one baseline, as every ratchet hs reads says it (NS-390, NS-927): `cached` where the reading has a cache to come from. */
export function against(compare: string, reading: number, baseline: number | undefined, cached?: boolean) {
  return { reading, baseline, status: judge(compare, reading, baseline), ...(cached === undefined ? {} : { cached }), existence: isExistence(compare, baseline) || undefined };
}

/** A nonincreasing ratchet at zero can tighten no further: it now asserts absence. */
export const isExistence = (compare: string, baseline: number | undefined) => baseline === 0 && compare.includes("nonincreasing");

/** NS-927: what a run says beside its verdict about the numbers it read: none of it fails, and none of it should pass unseen. */
export const ratchetNotes = (ratchets: RatchetResult[]): string[] =>
  ratchets.flatMap((r) => (r.status === "unbaselined" ? [`ratchet ${r.name} has no baseline yet, so ${r.reading} was judged against nothing: hs ratchets ${r.name} --update makes it`] : r.note ? [r.note] : []));

/**
 * Ratchets whose reading has moved well past their baseline the good way (by a tenth, and by more than one): the
 * gain is not held, so that much could be lost again with every gate still green. Each says how to hold it.
 */
export function drifted(ratchets: RatchetResult[]): string[] {
  return ratchets
    .filter((r) => r.status === "improved" && r.baseline !== undefined && r.reading !== undefined && Math.abs(r.reading - r.baseline) > Math.max(1, Math.abs(r.baseline) * 0.1))
    .map((r) => `ratchet ${r.name} is at ${r.reading} but holds only ${r.baseline}: that gain could be lost unnoticed; hs ratchets --update holds it`);
}

/**
 * The one judgment of a ratchet reading (NS-399): regressed fails, could-not-measure is unknown, everything else holds.
 * ratchetsVerdict (verify, gates), `hs measure`, `hs ratchets` and `hs ratchets NAME --run` all read it; none picks its own words.
 */
export const ratchetOutcome = (r: Pick<RatchetResult, "status">): Outcome => (r.status === "regressed" ? "fails" : r.status === "error" ? "unknown" : "holds");

/** A reading with its verdict word, for --json and receipts (added beside the old fields, never in place of them). */
export const withVerdict = <T extends Pick<RatchetResult, "status">>(r: T): T & { verdict: Outcome } => ({ ...r, verdict: ratchetOutcome(r) });

/** The glyph for a reading: ✓ only for a value hs read and judged to hold; · for a held value no command read (observed); ✗ fails; ? unknown. */
export const ratchetMark = (r: Pick<RatchetResult, "status">): string => (r.status === "observed" ? "·" : { holds: "✓", fails: "✗", unknown: "?" }[ratchetOutcome(r)]);

/** The outcome over several readings, as a gate would judge them (the worst: fails, then unknown, then holds). */
export const ratchetsOutcome = (rs: Pick<RatchetResult, "status">[]): Outcome => envelopeOutcome(rs.map((r) => ({ outcome: ratchetOutcome(r) })));

/** A ratchet's failure in words, or undefined when it held. */
export const ratchetReason = (r: RatchetResult): string | undefined => {
  // NS-472: a number read from a task that failed names the task's (fail) lines, not only the count.
  const lines = r.failed?.fails ?? [];
  // With what each expected and got: a landing that is refused keeps these words, and the run itself is gone (NS-1075).
  const why = r.failed?.why ?? [];
  const named = r.failed ? `; ${r.failed.task} failed: ${lines.slice(0, 5).map((l, i) => l.trim() + (why[i] ? `: ${why[i]}` : "")).join(" | ")}${lines.length > 5 ? ` (+${lines.length - 5} more)` : ""}` : "";
  return r.status === "error"
    ? r.stale ? `${r.name} was not measured: ${r.detail}` : `${r.name} could not be measured (${r.detail || "it printed nothing"})`
    : r.status !== "regressed"
      ? undefined
      : r.existence
        ? `${r.name} must stay at zero; found ${r.reading}${named}`
        : `${r.name} regressed ${r.baseline} → ${r.reading} (${r.compare})${r.file ? `; held at ${r.file}:${r.line} by provider ${r.provider}` : ""}${named}`;
};

export function ratchetsVerdict(rule: string, ratchets: RatchetResult[], config: HaystackConfig, revision: string, at: string, prefix = "") {
  const observations = ratchets.map((r) => {
    const c = config.ratchet?.[r.name];
    return ratchetObservation({ ...r, sources: c ? [c.command, c.from ? `${c.from} /${[c.pattern, ...(c.plus ?? [])].join("/ + /")}/` : undefined, c.baseline, ...(c.inputs ?? [])].filter((x): x is string => !!x) : r.file ? [r.file] : [] }, revision, at);
  });
  const fails = ratchets.filter((r) => ratchetOutcome(r) === "fails").map((r) => prefix + ratchetReason(r)!);
  const unknown = ratchets.filter((r) => ratchetOutcome(r) === "unknown").map((r) => ({ why: prefix + ratchetReason(r)!, cause: unmeasured(r) }));
  const next = ratchets.filter((r) => r.status === "regressed" || r.status === "error").map((r) => (r.provider || r.later ? "hs verify" : `hs ratchets ${r.name} --run${r.status === "error" ? " --fresh" : ""}`));
  // A held value with no command is the repository's own to gate, not an hs ratchet (NS-392): observed beside the verdict, never counted in it.
  const judged = observations.filter((o) => o.cause !== "unread");
  return { observations, verdict: verdictOf(rule, { n: judged.length, of: "ratchet" }, judged, fails, unknown, next) };
}

/** The line a run says of one ratchet. */
export const ratchetFinding = (r: RatchetResult, cached = false): string =>
  r.status === "observed"
    ? `observed ratchet ${r.name} ${r.detail}`
    : `${r.status} ratchet ${r.name} ${r.baseline ?? "—"} → ${r.reading ?? "?"}${r.provider ? ` (provider ${r.provider}: ${r.status === "error" ? r.detail : `${r.file}:${r.line}`})` : ""}${cached ? " (cached)" : ""}`;
