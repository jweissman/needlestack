// Initiatives as standing deltas (docs/design/2026-12-09-ways-of-working.md section 3): a target phrased as a change
// per sprint over something hs already measures.
//
//   [initiative.lean]
//   about = "the product gets smaller while it grows"
//   measure = "source_lines"           # any [measure.*] or [ratchet.*]
//   per_sprint = "-2%"                 # or "-50" (absolute), "+1": the sign is the required direction
//
// A sprint records its start as a date (its file's heading: `# Sprint S-4: 2026-12-01 → 2026-12-14`) and, once cycled,
// the date it closed. The measure's value "at the start" is the latest reading recorded on or before that date
// (readings.ndjson, which `hs measure NAME --trend` reads); "now" is the latest reading. With no reading at or before the start, the
// initiative is `unknown`, never met. Pure: readings and sprints come in, verdicts go out. Core: it imports nothing of hs's.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";

export interface Delta {
  /** -1 the measure must fall, +1 it must rise. */
  direction: -1 | 1;
  /** True for "-2%": a share of the start value. */
  relative: boolean;
  /** The size asked for, positive. */
  amount: number;
}

/** "-2%", "-50", "+1": a sign is required, as it is the direction. Throws a message naming what was written. */
export function parsePerSprint(text: string): Delta {
  const m = /^([+-])\s*(\d+(?:\.\d+)?)\s*(%?)$/.exec(String(text).trim());
  if (!m) throw new Error(`per_sprint "${text}" is not like "-2%", "-50" or "+1" (a sign, a number, and % for a share)`);
  return { direction: m[1] === "-" ? -1 : 1, relative: m[3] === "%", amount: Number(m[2]) };
}

export interface ReadingLike {
  name: string;
  kind: string;
  at: string;
  value?: number;
}

export interface SprintLike {
  id: string;
  start: string;
  end: string;
  closed?: string;
}

export type Verdict = "met" | "missed" | "unknown";

export interface Judgement {
  initiative: string;
  sprint: string;
  measure: string;
  per_sprint: string;
  verdict: Verdict;
  start?: number;
  now?: number;
  /** now - start. */
  delta?: number;
  /** The change asked for, in the measure's units, signed (a share of the start value when relative). */
  needed?: number;
  why?: string;
}

const dayOf = (at: string) => at.slice(0, 10);
const num = (n: number) => String(Math.round(n * 100) / 100);

/** The measure's readings in time order. Pins are not measures. */
function seriesOf(rs: ReadingLike[], measure: string): { at: string; value: number }[] {
  return rs
    .filter((r) => r.name === measure && r.kind !== "pin" && typeof r.value === "number")
    .map((r) => ({ at: r.at, value: r.value! }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** One initiative over one sprint: the reading at or before the start against the one at the end (or now, if running). */
export function judge(name: string, def: { measure: string; per_sprint: string }, sprint: SprintLike, rs: ReadingLike[]): Judgement {
  const base = { initiative: name, sprint: sprint.id, measure: def.measure, per_sprint: def.per_sprint };
  const d = parsePerSprint(def.per_sprint);
  const s = seriesOf(rs, def.measure);
  const before = s.filter((r) => dayOf(r.at) <= sprint.start).at(-1);
  if (!before) return { ...base, verdict: "unknown", why: `no reading of ${def.measure} on or before ${sprint.start} (the start of ${sprint.id}); hs measure records one` };
  const until = sprint.closed ?? sprint.end;
  const last = (sprint.closed ? s.filter((r) => dayOf(r.at) <= until) : s).at(-1);
  if (!last || last.at <= before.at) return { ...base, start: before.value, verdict: "unknown", why: `no reading of ${def.measure} after the start reading (${dayOf(before.at)})` };
  const delta = last.value - before.value;
  const needed = d.direction * (d.relative ? (Math.abs(before.value) * d.amount) / 100 : d.amount);
  const met = d.direction < 0 ? delta <= needed : delta >= needed;
  return { ...base, verdict: met ? "met" : "missed", start: before.value, now: last.value, delta, needed };
}

/** The words for a verdict: the initiative, the start value, the value now and the delta it needed. */
export function describe(j: Judgement): string {
  if (j.verdict === "unknown") return `${j.initiative} (${j.measure} ${j.per_sprint}) is unknown: ${j.why}`;
  return `${j.initiative} (${j.measure} ${j.per_sprint}) ${j.verdict}: ${num(j.start!)} at the start of ${j.sprint}, ${num(j.now!)} now (${j.delta! >= 0 ? "+" : ""}${num(j.delta!)}); needed ${j.needed! >= 0 ? "+" : ""}${num(j.needed!)}`;
}

/** Every declared initiative over one sprint. */
export function judgeAll(config: HaystackConfig, sprint: SprintLike, rs: ReadingLike[]): Judgement[] {
  return Object.entries(config.initiative ?? {}).map(([name, def]) => judge(name, def, sprint, rs));
}

/** The ones a sprint may not close over: missed or unknown. */
export const blocking = (js: Judgement[]) => js.filter((j) => j.verdict !== "met");

/** Initiatives missed in each of the last two closed sprints (an unknown is not a miss). */
export function missedTwice(config: HaystackConfig, closedSprints: SprintLike[], rs: ReadingLike[]): string[] {
  const last2 = closedSprints.filter((s) => s.closed).slice(-2);
  if (last2.length < 2) return [];
  return Object.keys(config.initiative ?? {}).filter((name) => last2.every((s) => judge(name, config.initiative![name]!, s, rs).verdict === "missed"));
}

/** Lint: each initiative's per_sprint parses and its measure is declared as a [measure.*] or [ratchet.*]. */
export function initiativeProblems(config: HaystackConfig): { name: string; message: string }[] {
  const out: { name: string; message: string }[] = [];
  for (const [name, def] of Object.entries(config.initiative ?? {})) {
    try {
      parsePerSprint(def.per_sprint);
    } catch (e) {
      out.push({ name, message: (e as Error).message });
    }
    if (!def.measure || !(config.measure?.[def.measure] || config.metric?.[def.measure] || config.ratchet?.[def.measure]))
      out.push({ name, message: `measure "${def.measure ?? ""}" is not a [measure.*] or [ratchet.*] in .haystack` });
  }
  return out;
}
