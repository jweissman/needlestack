// A question of one table (NS-685, docs/decisions/2026-12-22-questions-and-commands.md): the register's own flags, --where,
// --by and --fields, over every table of facts, as one SELECT. It is only text to SQL: fact-reports.ts asks it.

import { column, selectorSql, type Columns, type Step } from "../../../packages/lang/src/select-sql.ts";
import { unknownFields } from "../../../packages/lang/src/select.ts";
import { CURRENT, SETS, stepsFrom, type Link } from "./fact-tables.ts";

const RUN = "r.at, r.workflow, r.event, r.branch, r.sha";
/** Rows that hang from another row, with what a question of them needs to know of it: when, and at which commit. */
const WITH: Record<string, { from: string; adds: string[] }> = {
  landing_change: { from: "select c.*, l.at from landing_change c join landing l on l.key = c.landing", adds: ["at"] },
  landing_flake: { from: "select f.*, l.at from landing_flake f join landing l on l.key = f.landing", adds: ["at"] },
  ci_job: { from: `select j.*, ${RUN} from ci_job j join ci_run r on r.key = j.run`, adds: ["at", "workflow", "event", "branch", "sha"] },
  test_file: { from: `select f.*, ${RUN} from test_file f join ci_run r on r.key = f.run`, adds: ["at", "workflow", "event", "branch", "sha"] },
  test_case: { from: `select f.file, c.*, ${RUN} from test_case c join test_file f on f.id = c.test_file join ci_run r on r.key = f.run`, adds: ["file", "at", "workflow", "event", "branch", "sha"] },
};
/** How hs joins its tables: true of a row, and no answer to a question. A question may still name them. */
const PLUMBING = ["source", "key", "digest", "landing", "test_file"];
/** The column whose words another command takes: what --ids prints. */
const ID: Record<string, string> = {
  item: "id", capability: "id", pin: "id", proves: "item", spec: "file", reads: "spec", changed: "path", ratchet: "name", measure: "name", boundary: "name", file: "path", moved: "name", held: "path", journey: "name", lane: "id", decision: "name", sprint: "id", sprint_item: "item", file_change: "path", trunk_commit: "sha",
  item_event: "item", item_commit: "item", landing_change: "item", number_event: "name", pin_event: "capability", test_file: "file", test_case: "file", ci_job: "name", receipt: "capability", reading: "name",
};
export const idOf = (table: string): string | undefined => ID[table];

export interface Ask { where?: string; by?: string[]; fields?: string[]; order?: string; limit?: number; ids?: boolean; /** Only the rows of these ids. */ among?: string[] }

const split = (c: string) => `json_each(case when coalesce(${c}, '') = '' then '[]' else '["' || replace(replace(replace(${c}, '\\', '\\\\'), '"', '\\"'), ' ', '","') || '"]' end)`;

type ColumnsOf = (table: string) => readonly string[];
const fromOf = (table: string) => (WITH[table] ? `(${WITH[table].from})` : table);

/** A table as a selector reads it: its columns, and the tables it may step to. */
function columnsFor(table: string, columnsOf: ColumnsOf) {
  const adds = WITH[table]?.adds ?? [];
  const names = [...new Set([...adds.filter((c) => c === "file"), ...columnsOf(table), ...adds])];
  const aliases: Record<string, string> | undefined = table === "item" ? { tag: "tags", epic: "epics", component: "components" } : undefined;
  const steps = Object.fromEntries(Object.entries(stepsFrom(table)).map(([name, by]) => [name, () => stepTo(by, columnsOf)]));
  return { names, sets: SETS[table] ?? [], aliases, steps } satisfies Columns;
}

/** Each table on the way is asked once for the rows that lead on, not once for each row of the one before (NS-972). */
function stepTo(by: Link["by"], columnsOf: ColumnsOf): Step {
  const several = ([table, columns]: Link["by"][number]) => !!SETS[table]?.includes(columns);
  const listed = (columns: string) => columns.split(", ").map(column).join(", ");
  return {
    to: columnsFor(by.at(-1)![0], columnsOf),
    some(where) {
      let test = where;
      for (let k = by.length - 1; k > 0; k -= 2) {
        const [there, here] = [by[k]!, by[k - 1]!];
        const rows = `select ${listed(there[1])} from ${fromOf(there[0])} where ${test}`;
        const keys = several(there) ? `select s.value from (${rows}) t, ${split(`t.${column(there[1])}`)} s` : rows;
        test = several(here) ? `exists (select 1 from ${split(column(here[1]))} s where s.value in (${keys}))` : `(${listed(here[1])}) in (${keys})`;
      }
      return `(${test})`;
    },
  };
}

/** The SELECT for one table's question. `columnsOf` says the columns of a table; throws, in words, for a field it lacks. */
export function askSql(table: string, columnsOf: ColumnsOf, q: Ask): string {
  const cols = columnsFor(table, columnsOf);
  const { names, sets } = cols;
  const real = (f: string) => cols.aliases?.[f] ?? f;
  const from = fromOf(table);
  if (q.among?.length && !ID[table]) throw new Error(`${table} has no ids to be asked by: use --where`);
  const only = [...(q.where ? [`(${selectorSql(q.where, cols)})`] : []), ...(q.among?.length ? [`${column(ID[table]!)} in (${q.among.map((id) => `'${id.replaceAll("'", "''")}'`).join(", ")})`] : [])];
  const where = only.length ? ` where ${only.join(" and ")}` : "";
  const known = (fields: string[]) => unknownFields(fields, [...names, ...Object.keys(cols.aliases ?? {})]);
  const down = q.order?.startsWith("-") ? " desc" : "";
  const order = q.order?.replace(/^-/, "");
  const limit = q.limit === undefined ? "" : ` limit ${q.limit}`;
  if (q.ids) {
    const id = ID[table];
    if (!id) throw new Error(`${table} has no ids to print: ask for a column with --fields`);
    if (order) known([order]);
    const first = order ? `min(${column(real(order))})${down}` : WITH[table] ? "1" : "min(rowid)";
    return `select ${column(id)} id from ${from}${where}${where ? " and" : " where"} ${column(id)} is not null group by 1 order by ${first}${limit}`;
  }
  if (q.by?.length) {
    known(q.by);
    if (order && order !== "n") unknownFields([order], [...q.by, "n"]);
    const many = q.by.map((f, k) => (sets.includes(real(f)) ? ` left join ${split(column(real(f)))} s${k}` : "")).join("");
    const keys = q.by.map((f, k) => `coalesce(${sets.includes(real(f)) ? `s${k}.value` : `t.${column(real(f))}`}, '(none)') ${column(f)}`);
    const nth = q.by.map((_, k) => k + 1).join(", ");
    return `select ${keys.join(", ")}, count(*) n from (select * from ${from}${where}) t${many} group by ${nth} order by ${order ? `${column(order)}${down}` : "n desc"}, ${nth}${limit}`;
  }
  const fields = q.fields?.length ? q.fields : names.filter((n) => !PLUMBING.includes(n));
  known(fields);
  if (order) known([order]);
  const newest = names.includes("at") && !(table in CURRENT) ? ` order by "at" desc` : "";
  return `select ${fields.map((f) => `${column(real(f))}${real(f) === f ? "" : ` ${column(f)}`}`).join(", ")} from ${from}${where}${order ? ` order by ${column(real(order))}${down}` : newest}${limit}`;
}
