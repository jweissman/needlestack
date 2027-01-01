// Cold tests: would a newcomer get anywhere? A cold regime is an agent that has never seen this project, given one
// task in a fresh copy of a fixture (or of this repository), and judged against criteria:
//
//   [cold.adopt-kestrel]
//   about = "a newcomer adopts hs in a repository with its own bugs file, from the README alone"
//   fixture = "examples/kestrel"        # copied fresh for each run; omit for a fresh copy of this repository
//   profile = "local"                   # the [agent.*] that plays the newcomer
//   prompt = "You have never used hs. …"
//   criteria = [
//     "file .haystack",                 # checks, a closed vocabulary: file PATH · contains PATH TEXT · hs ARGS
//     "hs verify",
//     "judge: Did the agent report the project's health as a number?",   # a local model answers from the transcript
//   ]
//
// Every criterion scores 0 or 1 (a judge's "unsure" is 0.5); a run's score is their mean, 0–1. What gates and counts is the mechanical
// criteria's mean (gateScore): judges are advisory until measured (NS-305). Reports are kept in docs/cold/REGIME/DATE.json, committed, so the evidence travels with the claims. A gate requirement
// `cold >= 0.8` (or `cold: NAME >= 0.8`) passes only when, for each regime, at least two of its last three runs
// scored at least 0.8 AND all three are current (within 21 days). hs readiness says where they stand.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";

/** What a cold run needs of its caller (not the executor's context: reports must not knot into the executor). */
export interface RunContext {
  root: string;
  revision: string;
  config: HaystackConfig;
}

export interface ColdRegime {
  name: string;
  about?: string;
  fixture?: string;
  profile?: string;
  prompt: string;
  criteria: string[];
  timeout?: number;
}

export interface CriterionResult {
  criterion: string;
  kind: "check" | "judge";
  value: number;
  why: string;
}

export interface ColdReport {
  regime: string;
  at: string;
  revision: string;
  profile: string;
  score: number;
  minutes: number;
  criteria: CriterionResult[];
  /** What the agent did, briefly: its commands and its last words. */
  commands: string[];
  said: string;
}

export const WINDOW_DAYS = 21;
export const coldDir = (config: RunContext["config"]) => config.cold_dir ?? "docs/cold";

export function regimesOf(config: RunContext["config"]): ColdRegime[] {
  const raw = (config as { cold?: Record<string, Omit<ColdRegime, "name">> }).cold ?? {};
  return Object.entries(raw).map(([name, r]) => ({ name, ...r }));
}

export function readReports(root: string, config: RunContext["config"], regime?: string): ColdReport[] {
  const dir = join(root, coldDir(config));
  if (!existsSync(dir)) return [];
  const out: ColdReport[] = [];
  for (const r of readdirSync(dir)) {
    if (regime && r !== regime) continue;
    const sub = join(dir, r);
    try {
      for (const f of readdirSync(sub).filter((f) => f.endsWith(".json"))) out.push(JSON.parse(readFileSync(join(sub, f), "utf8")) as ColdReport);
    } catch {
      // not a regime folder
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export interface Standing {
  regime: string;
  last: ColdReport[];
  /** At least two of the last three at or above the bar, and all three current. */
  passes: boolean;
  /** The median of the last three, 0–1, when they are current; undefined otherwise. */
  score?: number;
  why: string;
}

/** Where a regime stands against a bar: the rule a gate and hs readiness both read. */
/**
 * What gates (NS-305): the mean of the mechanical criteria (file, contains, hs), which a machine checks. A judge's
 * answer is advisory until its error rate is measured; a run with only judges falls back to its whole score.
 */
export function gateScore(r: Pick<ColdReport, "score" | "criteria">): number {
  const mechanical = r.criteria.filter((c) => c.kind !== "judge");
  return mechanical.length ? Math.round((mechanical.reduce((n, c) => n + c.value, 0) / mechanical.length) * 100) / 100 : r.score;
}

export function standing(regime: string, reports: ColdReport[], bar = 0.8, now = new Date()): Standing {
  const last = reports.filter((r) => r.regime === regime).slice(-3);
  const current = last.filter((r) => now.getTime() - Date.parse(r.at) <= WINDOW_DAYS * 86_400_000);
  const above = last.filter((r) => gateScore(r) >= bar).length;
  const sorted = current.map((r) => gateScore(r)).sort((a, b) => a - b);
  const score = current.length ? sorted[Math.floor((sorted.length - 1) / 2)] : undefined;
  if (last.length < 3) return { regime, last, passes: false, score, why: `${last.length} of 3 runs so far` };
  if (current.length < 3) return { regime, last, passes: false, score, why: `${3 - current.length} of the last 3 runs are older than ${WINDOW_DAYS} days` };
  return { regime, last, passes: above >= 2, score, why: `${above} of the last 3 at ${bar} or better` };
}

/** The newcomers line of readiness, with a 0–100 score: the mean of each regime's current median; unknown with no current runs. */
/** A regime judged only by a model is advisory (NS-305): shown, but it neither gates nor counts. */
export const advisoryOnly = (r: Pick<ColdRegime, "criteria">) => r.criteria.every((c) => /^judge:/.test(c.trim()));

/** A row of the journey table; counted and passes read back from SQLite as 1 or 0. */
export interface Journey { name: string; counted: boolean | number; runs: number; passes: boolean | number; score: number | null; tried: string | null }

/** Where each declared journey stands: what hs facts journey lists, and what the newcomers line counts (NS-764). */
export function journeys(root: string, config: RunContext["config"], now = new Date()): Journey[] {
  const regimes = regimesOf(config);
  const reports = regimes.length ? readReports(root, config) : [];
  return regimes.map((r) => {
    const s = standing(r.name, reports, 0.8, now);
    return { name: r.name, counted: !advisoryOnly(r), runs: s.last.length, passes: s.passes, score: s.score ?? null, tried: s.last.at(-1)?.at.slice(0, 10) ?? null };
  });
}

export function coldFacet(root: string, config: RunContext["config"], now = new Date(), rows: Journey[] = journeys(root, config, now)): { score: number; known: boolean; says: string; top: string[] } {
  const regimes = rows.filter((r) => r.counted);
  if (!regimes.length) return { score: 0, known: false, says: rows.length ? "only advisory regimes (judges, no mechanical criteria)" : "not tested: no journey is declared", top: [] };
  const scored = regimes.filter((r) => r.score !== null);
  if (!scored.length) return { score: 0, known: false, says: `${regimes.length} journey${regimes.length === 1 ? "" : "s"} declared, none tried in the last ${WINDOW_DAYS} days`, top: [] };
  const score = Math.round((scored.reduce((n, r) => n + r.score!, 0) / scored.length) * 100);
  const failing = regimes.filter((r) => !r.passes).map((r) => r.name);
  // The day of the oldest try the score rests on, and the journeys it leaves out: a score says what it is of (NS-755).
  const last = regimes.flatMap((r) => r.tried ?? []).sort()[0];
  const judged = rows.filter((r) => !r.counted);
  const aside = judged.length ? ` · not counted, as only a model judges ${judged.length === 1 ? "it" : "them"}: ${judged.map((r) => `${r.name} (${r.score === null ? `not tried in the last ${WINDOW_DAYS} days` : r.passes ? "passes" : "fails"})`).join(", ")}` : "";
  return { score, known: true, says: `${regimes.length - failing.length} of ${regimes.length} journeys pass${scored.length < regimes.length ? ` · ${regimes.length - scored.length} not tried in the last ${WINDOW_DAYS} days` : ""}${last ? `, tried ${last}` : ""}${aside}`, top: failing.slice(0, 3) };
}

/** A gate requirement: `cold >= 0.8` (every regime) or `cold: NAME >= 0.8`. */
export function coldRule(rule: string, root: string, config: RunContext["config"], now = new Date()): { ok: boolean; detail: string; regimes: number } | null {
  const m = /^cold(?::\s*(\S+))?\s*>=\s*([0-9.]+)$/.exec(rule.trim());
  if (!m) return null;
  const bar = Number(m[2]);
  const names = m[1] ? [m[1]] : regimesOf(config).filter((r) => !advisoryOnly(r)).map((r) => r.name);
  if (!names.length) return { ok: false, regimes: 0, detail: regimesOf(config).length ? "only advisory cold regimes (judged by a model); a gate needs mechanical criteria" : "no cold regimes declared" };
  const reports = readReports(root, config);
  const st = names.map((n) => standing(n, reports, bar, now));
  const bad = st.filter((s) => !s.passes);
  return { ok: !bad.length, regimes: st.length, detail: bad.length ? bad.map((s) => `${s.regime}: ${s.why}`).join("; ") : st.map((s) => `${s.regime}: ${s.why}`).join("; ") };
}
