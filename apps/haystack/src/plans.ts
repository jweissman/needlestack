// Reports that feed one another (NS-770, docs/design/2026-12-23-composable-reports.md). A report says what it returns; a plan is reports in
// order, where a step may take a column of an earlier step's rows; and what a step could not show stays with that step. Plans are data:
// asking.ts answers them. A view (views/) is given that function and nothing else, so all it can show came through here.

import { FLOW_REPORTS } from "./flow-reports.ts";
import type { Coverage, RowOf, Value } from "./gold.ts";
import { NIGHTLY_REPORTS } from "./nightly-reports.ts";
import { STAKE_REPORTS } from "./stake-reports.ts";

export const GOLD = { ...NIGHTLY_REPORTS, ...FLOW_REPORTS, ...STAKE_REPORTS };
export type GoldName = keyof typeof GOLD;
export type Row<R extends GoldName> = RowOf<(typeof GOLD)[R]>;

/** `take`: parameters filled from an earlier step: the values of one column, where its row says so. With none of them, the step is not asked. */
export interface Step { readonly ask: GoldName; readonly take?: Readonly<Record<string, { from: string; column: string; where?: Readonly<Record<string, readonly Value[]>> }>> }

export const PLANS = {
  /** What was red and slow each night, and what those files prove in this checkout now. */
  nightly: {
    reds: { ask: "slow-reds" },
    proves: { ask: "proves-now", take: { files: { from: "reds", column: "file", where: { verdict: ["confirmed", "cannot tell"] } } } },
  },
  /** What my edits reach, and what that proves. */
  "at-stake": {
    changed: { ask: "changed-files" },
    reached: { ask: "reached" },
    proves: { ask: "proves-now", take: { files: { from: "reached", column: "spec" } } },
  },
  /** What else is known of tests that failed. */
  behind: { known: { ask: "behind-failures" }, runs: { ask: "test-runs" } },
  /** What to run first for my edits, in the time there is. */
  near: { changed: { ask: "changed-files" }, near: { ask: "near" } },
  /** What failed in CI lately, whatever my edits reach. */
  "lately-red": { red: { ask: "lately-red" } },
  /** How old the open work is, and its pace. */
  moved: { since: { ask: "trunk-since" } },
  flow: { ages: { ask: "item-ages" }, weeks: { ask: "weekly-flow" } },
} as const satisfies Record<string, Record<string, Step>>;
export type PlanName = keyof typeof PLANS;

/** A step's answer. `asked` is false where there was nothing to ask about: no rows then says nothing. */
export interface Told<R extends GoldName> { asked: boolean; rows: Row<R>[]; coverage: Coverage[] }
export type Answers<P extends PlanName> = { [S in keyof (typeof PLANS)[P]]: (typeof PLANS)[P][S] extends { ask: infer R extends GoldName } ? Told<R> : never };
/** Undefined where hs keeps no history and the plan asks for it. */
export type AskPlan = <P extends PlanName>(plan: P, params?: Record<string, Value>) => Promise<Answers<P> | undefined>;

/** Everything the steps said of their reach, each once and in their order. */
export const said = (answers: Record<string, { coverage: Coverage[] }>): Coverage[] => [...new Map(Object.values(answers).flatMap((a) => a.coverage.map((c) => [c.says, c]))).values()];
