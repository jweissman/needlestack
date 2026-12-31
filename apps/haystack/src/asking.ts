// How a command asks the facts (NS-687, docs/decisions/2026-12-22-questions-and-commands.md): one question in, its rows and what
// they cannot show out. hs facts prints what this returns; any other command that shows a fact asks here too, and adds words.
// askPlan (NS-770) answers reports that feed one another.

import { currentOf, wordsOfFiles, type About } from "./current.ts";
import { ABOUT } from "./context-reports.ts";
import type { RunContext } from "./run-context.ts";
import { caveats, parametersOf, QuestionError, reader, reportsOf, type Answer, type Value } from "./fact-reports.ts";
import type { Name } from "./fact-tables.ts";
import { trunkOf, trunkRefJob } from "./git-trunk.ts";
import { indexJob, memoScope, prefetch, statusJob } from "./gitmemo.ts";
import { keepHead } from "./head.ts";
import { waiting } from "./phase.ts";
import { worktreesJob } from "./lanes.ts";
import { entering } from "./observation.ts";
import type { Cell, Coverage } from "./gold.ts";
import { GOLD, PLANS, type Answers, type GoldName, type PlanName, type Step } from "./plans.ts";
import { makeTables, relationsOf, warehouse, warehousePath } from "./warehouse.ts";

export type { Value };
/** `notes` is `coverage` in words alone. */
export type Asked = Answer & { coverage: Coverage[]; notes: string[] };

export interface Question {
  sql: string;
  params?: Record<string, Value>;
  /** Of `term`, it reads only the rows of these words: an item's, or those given (NS-781). */
  about?: About;
}

/**
 * One reading: what happened comes from one state of the file (NS-735), and each table of what is so now is read once. Those `first` needs are read before
 * the file is opened, since counting a file's lines keeps them there; the rest when a question comes to them. Undefined where hs keeps no history and one of
 * `sqls` asks for it.
 */
const reading: typeof read = (...given) => waiting("reading the register, the code and what is on record", () => memoScope(() => read(...given))); // one status and one tip of the trunk for all of it (NS-774)
async function read<T>(context: RunContext, sqls: string[], first: string[], use: (ask: (q: Question) => Promise<Asked>) => Promise<T>, about?: About): Promise<T | undefined> {
  const ctx = entering(context);
  // git is asked together what the parts below ask it for, and walks the files while the history is brought up to date (NS-780).
  const now = first.flatMap((s) => relationsOf(s).now);
  const happened = new Set(sqls.flatMap((s) => relationsOf(s).history));
  if ([...happened].some((t) => /^(ci|test)_/.test(t))) happened.add("ci_poll"); // what is said of how old those are
  const history = happened.size > 0;
  if (now.length || history)
    void prefetch(ctx.root, {
      ...(now.length ? statusJob : {}),
      ...(now.includes("lane") ? worktreesJob : {}),
      ...(now.some((t) => /^(file|doc|term)$/.test(t)) ? indexJob : {}),
      ...(history ? trunkRefJob(trunkOf(ctx.root, ctx.config.land?.trunk)) : {}),
    });
  // What is so now is said of a revision, which wants the status: waited for, where asking for it would start a second one (NS-971).
  // The documents and the words of the files' names are read meanwhile, which need nothing of it (NS-1022).
  const papers = now.some((t) => t === "doc" || t === "term") ? import("./decide.ts").then((d) => d.documentFacts(ctx.root, ctx.config)) : undefined;
  if (now.length) await Promise.all([prefetch(ctx.root, statusJob), papers, now.includes("term") ? wordsOfFiles(ctx.root) : undefined]);
  let path = ":memory:";
  // Only a question of what happened brings the warehouse up to date.
  if (history) {
    const db = await warehouse(ctx.root, ctx.config, happened);
    if (!db) return undefined;
    db.close();
    path = warehousePath(ctx.root)!;
  }
  const told = new Map<Name, Coverage[]>();
  const load = async (wanted: string[]) => {
    const tables = [...new Set(wanted.flatMap((s) => relationsOf(s).now))].filter((t) => !told.has(t));
    // Every question of the reading says which columns it sees, so a table read for the first is whole enough for the last.
    const now = await currentOf(ctx, sqls, tables, about);
    for (const t of tables) told.set(t, now.coverage);
    return now;
  };
  const before = await load(first);
  const from = reader(path, (db) => (path === ":memory:" && makeTables(db), before.fill(db)));
  try {
    return await use(async ({ sql, params = {} }) => {
      const reads = relationsOf(sql);
      if (reads.now.some((t) => !told.has(t))) from.fill((await load([sql])).fill);
      const seen = [...new Set(reads.now.flatMap((t) => told.get(t)!))];
      // SQLite leaves out a joined table that cannot change the answer, so a question can name one it does not read.
      if (reads.history.some((t) => /^(ci|test)_/.test(t))) seen.push(...caveats(from, params.workflow === undefined ? undefined : String(params.workflow), typeof params.runs === "number" ? params.runs : undefined, params.event === undefined ? undefined : String(params.event), params.branch === undefined ? undefined : String(params.branch)));
      // The rows of a register's history say nothing of the versions a partial clone leaves out.
      const absent = reads.history.includes("item_event") ? (from.ask("select bytes n from source where path = 'absent:register'").rows[0] as { n: number } | undefined)?.n : 0;
      if (absent) seen.push({ scope: "history", of: "register", missing: true, says: `${absent} versions of the register are not in this partial clone, so what they changed is dated later or left out: hs facts refresh register` });
      return { ...from.ask(sql, params), coverage: seen, notes: seen.map((c) => c.says) };
    });
  } finally {
    from.close();
    keepHead(ctx.root); // the first question after a commit asks git for HEAD's short id, and the rest do not
  }
}

/** The answers to several questions of one reading. Undefined where hs keeps no history and it is asked for. */
export const askedAll = (ctx: RunContext, questions: Question[]): Promise<Asked[] | undefined> => {
  const sqls = questions.map((q) => q.sql);
  return reading(ctx, sqls, sqls, async (ask) => {
    const out: Asked[] = [];
    for (const q of questions) out.push(await ask(q));
    return out;
  }, questions.length === 1 ? questions[0]!.about : undefined);
};

export const asked = async (ctx: RunContext, sql: string, params?: Record<string, Value>, about?: About): Promise<Asked | undefined> => (await askedAll(ctx, [{ sql, params, about }]))?.[0];

const wordsIn = (json: string): string[] => {
  try {
    return [JSON.parse(json)].flat().map(String);
  } catch {
    return []; // the question itself says what is wrong with it
  }
};

/** A named report as a question, with its own values for what `params` leaves out. */
export function report(ctx: RunContext, name: string, params: Record<string, Value> = {}): Question {
  const r = reportsOf(ctx.config.report)[name];
  if (!r) throw new QuestionError(`no report "${name}"`);
  const given: Record<string, Value> = { ...r.params, ...params };
  // A repository's own report of that name may read any word.
  const by = ctx.config.report?.[name] ? undefined : ABOUT[name];
  const about = by === undefined || given[by] === undefined ? undefined : by === "id" ? { item: String(given.id) } : by === "path" ? { path: String(given.path) } : { words: wordsIn(String(given.words)) };
  return { sql: r.sql, params: given, ...(about ? { about } : {}) };
}

/** A repository's own report in the place of one of hs's: each cell is what that one says it returns, or a view would leave the row out without a word. */
function checkedRows(name: GoldName, rows: Record<string, unknown>[]): void {
  for (const [column, cell] of Object.entries(GOLD[name].returns) as [string, Cell][])
    for (const r of rows) {
      const v = r[column];
      const [type, empty] = typeof cell === "string" ? [cell.startsWith("text") ? "string" : "number", cell.endsWith("?")] : ["string", false];
      if (v === null ? empty : typeof v === type && (typeof cell === "string" || cell.includes(v as string))) continue;
      throw new QuestionError(`the report ${name}, as this repository has it, returns ${JSON.stringify(v)} in ${column}, which holds ${typeof cell === "string" ? cell.replace("?", ", or nothing") : `one of: ${cell.join(", ")}`}`);
    }
}

/** The steps of a plan (plans.ts), each asked of one reading. `params` go to every step whose report has them; a step takes the rest from the rows of one before it. */
export async function askPlan<P extends PlanName>(ctx: RunContext, plan: P, params: Record<string, Value> = {}): Promise<Answers<P> | undefined> {
  const steps = Object.entries(PLANS[plan] as Record<string, Step>).map(([name, step]) => ({ name, step, q: report(ctx, step.ask) }));
  const stray = Object.keys(params).find((p) => !steps.some(({ q }) => parametersOf(q.sql).includes(p)));
  if (stray) throw new QuestionError(`the plan ${plan} takes no ${stray}`);
  return reading(ctx, steps.map((s) => s.q.sql), steps.flatMap((s) => (s.step.take ? [] : [s.q.sql])), async (ask) => {
    const told: Record<string, { asked: boolean; rows: Record<string, unknown>[]; coverage: Coverage[] }> = {};
    for (const { name, step, q } of steps) {
      const taken = Object.entries(step.take ?? {}).map(([param, t]) => {
        const rows = told[t.from]!.rows.filter((r) => Object.entries(t.where ?? {}).every(([c, may]) => may.includes(r[c] as Value)));
        return [param, [...new Set(rows.map((r) => r[t.column]))]] as const;
      });
      if (taken.some(([, values]) => !values.length)) {
        told[name] = { asked: false, rows: [], coverage: [] };
        continue;
      }
      const own = Object.fromEntries(Object.entries(params).filter(([p]) => parametersOf(q.sql).includes(p)));
      const a = await ask({ sql: q.sql, params: { ...q.params, ...own, ...Object.fromEntries(taken.map(([p, values]) => [p, JSON.stringify(values)])) } });
      // A repository may have a report of the same name (.haystack): it must still return what the next step and the view read.
      const lost = Object.keys(GOLD[step.ask].returns).find((c) => !a.columns.includes(c));
      if (lost) throw new QuestionError(`the report ${step.ask}, as this repository has it, returns no ${lost}`);
      if (ctx.config.report?.[step.ask]) checkedRows(step.ask, a.rows);
      told[name] = { asked: true, rows: a.rows, coverage: a.coverage };
    }
    return told as unknown as Answers<P>;
  });
}
