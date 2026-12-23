// How a command asks the facts (NS-687, docs/decisions/2026-12-22-questions-and-commands.md): one question in, its rows and what
// they cannot show out. hs facts prints what this returns; any other command that shows a fact asks here too, and adds words.

import { current } from "./current.ts";
import type { RunContext } from "./execute.ts";
import { caveats, QuestionError, reader, reportsOf, type Answer, type Value } from "./fact-reports.ts";
import { makeTables, relationsOf, warehouse, warehousePath } from "./warehouse.ts";

export type { Value };
export type Asked = Answer & { notes: string[] };

const CI = ["ci_run", "ci_job", "ci_poll", "test_file", "test_case"];

export interface Question { sql: string; params?: Record<string, Value> }

/**
 * The answers to several questions of one reading: the warehouse is brought up to date once, each table of what is so now is read once, and every
 * answer, with what it cannot show, comes from one state of the file (NS-735). Undefined where hs keeps no history and it is asked for.
 */
export async function askedAll(ctx: RunContext, questions: Question[]): Promise<Asked[] | undefined> {
  const reads = questions.map((q) => relationsOf(q.sql));
  let path = ":memory:";
  // Only a question of what happened brings the warehouse up to date.
  if (reads.some((r) => r.history.length)) {
    const db = await warehouse(ctx.root, ctx.config);
    if (!db) return undefined;
    db.close();
    path = warehousePath(ctx.root)!;
  }
  const now = await current(ctx, ...questions.map((q) => q.sql));
  // SQLite leaves out a joined table that cannot change the answer, so a question can name one it does not read.
  // The rows of a register's history say nothing of the versions a partial clone leaves out.
  const from = reader(path, (db) => (path === ":memory:" && makeTables(db), now.fill(db)));
  try {
    return questions.map(({ sql, params = {} }, i) => {
      const seen = reads[i]!.history.some((t) => CI.includes(t)) ? caveats(from, params.workflow === undefined ? undefined : String(params.workflow), typeof params.runs === "number" ? params.runs : undefined, params.event === undefined ? undefined : String(params.event)) : [];
      const absent = reads[i]!.history.includes("item_event") ? (from.ask("select bytes n from source where path = 'absent:register'").rows[0] as { n: number } | undefined)?.n : 0;
      if (absent) seen.push(`${absent} versions of the register are not in this partial clone, so what they changed is dated later or left out: hs facts refresh register`);
      return { ...from.ask(sql, params), notes: [...now.notes, ...seen] };
    });
  } finally {
    from.close();
  }
}

export const asked = async (ctx: RunContext, sql: string, params?: Record<string, Value>): Promise<Asked | undefined> => (await askedAll(ctx, [{ sql, params }]))?.[0];

/** A named report as a question, with its own values for what `params` leaves out. */
export function report(ctx: RunContext, name: string, params: Record<string, Value> = {}): Question {
  const r = reportsOf(ctx.config.report)[name];
  if (!r) throw new QuestionError(`no report "${name}"`);
  return { sql: r.sql, params: { ...r.params, ...params } };
}
