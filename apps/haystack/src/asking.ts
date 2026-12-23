// How a command asks the facts (NS-687, docs/decisions/2026-12-22-questions-and-commands.md): one question in, its rows and what
// they cannot show out. hs facts prints what this returns; any other command that shows a fact asks here too, and adds words.

import { current } from "./current.ts";
import type { RunContext } from "./execute.ts";
import { ask, caveats, QuestionError, reportsOf, type Answer, type Value } from "./fact-reports.ts";
import { FACT_TABLES } from "./fact-tables.ts";
import { warehouse, warehousePath } from "./warehouse.ts";

export type { Value };
export type Asked = Answer & { notes: string[] };

const HISTORY = new RegExp(`(?<![.\\w])(${[...FACT_TABLES, "source"].join("|")})\\b`, "i");
const CI = /\b(ci_run|ci_job|test_file|test_case)\b/;

export interface Question { sql: string; params?: Record<string, Value>; /** A question that reads the same tables, when the SQL quotes other words like them. */ about?: string }

/** The answers to several questions of one reading: the warehouse is brought up to date once, and each table of what is so now is read once. Undefined where hs keeps no history and it is asked for. */
export async function askedAll(ctx: RunContext, questions: Question[]): Promise<Asked[] | undefined> {
  const about = questions.map((q) => q.about ?? q.sql).join("\n");
  let path = ":memory:";
  // Only a question of what happened brings the warehouse up to date.
  if (HISTORY.test(about)) {
    const db = await warehouse(ctx.root, ctx.config);
    if (!db) return undefined;
    db.close();
    path = warehousePath(ctx.root)!;
  }
  const now = await current(ctx, about);
  return questions.map(({ sql, params = {}, about = sql }) => {
    const seen = CI.test(about) ? caveats(path, params.workflow === undefined ? undefined : String(params.workflow), typeof params.runs === "number" ? params.runs : undefined) : [];
    return { ...ask(path, sql, params, now.fill), notes: [...now.notes, ...seen] };
  });
}

export const asked = async (ctx: RunContext, sql: string, params?: Record<string, Value>, about?: string): Promise<Asked | undefined> => (await askedAll(ctx, [{ sql, params, about }]))?.[0];

/** A named report as a question, with its own values for what `params` leaves out. */
export function report(ctx: RunContext, name: string, params: Record<string, Value> = {}): Question {
  const r = reportsOf(ctx.config.report)[name];
  if (!r) throw new QuestionError(`no report "${name}"`);
  return { sql: r.sql, params: { ...r.params, ...params } };
}
