// The gate requirements a higher layer owns: `cold >= 0.8`, `health >= 70` (handlers.ts registers them, NS-308). Apart
// from gate.ts so that registering them at startup does not load what judges a gate.

import type { Cause, FailedTest, Observation, Outcome } from "./evidence.ts";
import { registerShape } from "./requirements.ts";
import type { RunContext } from "./run-context.ts";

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

export interface Rule {
  match: RegExp;
  judge: (ctx: RunContext, req: string, m: RegExpExecArray) => Promise<Omit<RequirementResult, "requirement">>;
}

export const rules: Rule[] = [];

export function rule(r: Rule): void {
  rules.push(r);
  registerShape(r.match);
}
