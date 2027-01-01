// What a gate's requirement answers, and the requirements a higher layer owns: `cold >= 0.8`, `readiness >= 70` (handlers.ts registers them, NS-308).
// Apart from gate.ts so that registering them at startup does not load what judges a gate.

import type { Cause, FailedTest, Observation, Outcome, Over, Verdict } from "./evidence.ts";
import { registerShape } from "./requirements.ts";
import type { RunContext } from "./run-context.ts";

interface Said {
  detail: string[];
  /** What it read; a rule that reports none is judged on its words alone. */
  observations?: Observation[];
  /** How many things it is over (NS-1144). */
  over?: Over;
  /** The smallest next commands (NS-324). */
  next?: string[];
  /** The items that show it does not hold (NS-695). */
  witnesses?: string[];
  /** The tests that failed, where they are known (NS-942). */
  failed?: FailedTest[];
  /** Never run, so nothing is known of it: put off, or blocked by an earlier one of a fail-fast gate. Never a pass. */
  notRun?: boolean;
}

/**
 * A judge's answer (NS-977): it holds, it fails, or it is not known (NS-393), and then the answer says why not. A gate passes only when every one
 * holds, and one that holds says over how many things (NS-1144). Whether it passed is worked out from this, in `resultOf`, and is no judge's to say.
 */
export type Judged = Said & ({ outcome: "holds"; over: Over; causes?: undefined } | { outcome: "fails"; causes?: Cause[] } | { outcome: "unknown"; causes: Cause[] });

export interface RequirementResult extends Said {
  requirement: string;
  passed: boolean;
  outcome: Outcome;
  causes?: Cause[];
  /** Fail-fast: never run, because this earlier requirement did not hold ("blocked by REQ"). */
  blockedBy?: string;
}

export const resultOf = (requirement: string, judged: Judged): RequirementResult => ({ requirement, passed: judged.outcome === "holds", ...judged });

export const holdsIf = (ok: boolean, said: Said & { over: Over }): Judged => ({ ...said, outcome: ok ? "holds" : "fails" });

export const unknown = (why: string, cause: Cause, next: string[], more: Partial<Said> = {}): Judged => ({ outcome: "unknown", detail: [why], causes: [cause], ...(next.length ? { next } : {}), ...more });

/** A requirement that cannot be judged because it is misconfigured: unknown, cause config (NS-393). */
export const misconfigured = (problem: string): Judged => unknown(problem, "config", ["hs lint"]);

/** A verdict over a set of checks (evidence.ts), as a requirement's answer. */
export function judgedBy({ observations, verdict: v }: { observations: Observation[]; verdict: Verdict }): Judged {
  const said = { detail: v.explanation, over: v.over ?? { n: observations.length, of: "observation" }, observations, next: v.next, ...(v.failed ? { failed: v.failed } : {}) };
  return v.outcome === "holds" ? { ...said, outcome: v.outcome } : v.outcome === "fails" ? { ...said, outcome: v.outcome, causes: v.causes } : { ...said, outcome: v.outcome, causes: v.causes ?? ["broke"] };
}

/** What a judge is asked: the requirement as written, what stands after its colon, and when. */
export interface Asked {
  ctx: RunContext;
  req: string;
  arg: string;
  gate: string;
  at: string;
}
export type Judge = (asked: Asked) => Promise<Judged>;

export interface Rule {
  match: RegExp;
  judge: (ctx: RunContext, req: string, m: RegExpExecArray) => Promise<Judged>;
}

export const rules: Rule[] = [];

export function rule(r: Rule): void {
  rules.push(r);
  registerShape(r.match);
}
