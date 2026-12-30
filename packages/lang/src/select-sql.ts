// The same selector as SQL (NS-685): what `matches` (select.ts) says of one thing's fields, said of a table's rows, so a
// selector means the same over the register in memory and over any table of facts. select-sql.test.ts holds the two together.
//
// A database knows two things text does not. A column of numbers compares as numbers, and a column of times (`at`, or a
// name ending in _at) as times: `at >= 2026-12-01`, or `at >= -7d` for the last seven days (also h and w). A date is that whole day, in UTC: a time is
// after it, before it or in it, and never two of the three (NS-1018).

import { decimal, fieldsOf, ordinalOf, parseSelector, PROSE, unknownFields } from "./select.ts";

type Node = ReturnType<typeof parseSelector>;

export interface Columns {
  names: readonly string[];
  /** Columns that hold several words with a space between them (tags, needs). */
  sets?: readonly string[];
  /** Another name for a column: the register says `tag` for one of its tags. */
  aliases?: Record<string, string>;
  /** The related tables a selector may step to, by the name of the step. */
  steps?: Record<string, () => Step>;
}

export interface Step {
  to: Columns;
  /** The condition on this row that some row there, of those `where` picks, is related to it. */
  some(where: string): string;
}

const TIME = /(^|_)at$/;
const DAY = /^\d{4}-\d\d-\d\d$/;
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
export const column = (name: string) => `"${name.replaceAll('"', '""')}"`;

const isNumber = (c: string) => `(typeof(${c}) in ('integer', 'real'))`;
/** Lower case. SQLite's own knows A to Z alone, so the other letters of the value looked for are lowered one by one: no others can make a difference to it. */
const lower = (c: string, w: string) =>
  [...new Set(w)].reduce((sql, ch) => (ch > "\u007f" && ch.toUpperCase() !== ch && count(ch.toUpperCase()) === 1 ? `replace(${sql}, ${quote(ch.toUpperCase())}, ${quote(ch)})` : sql), `lower(${c})`);
/** The same without the # a tag may be written with. */
const plain = (c: string, w: string) => `substr(${lower(c, w)}, 1 + (${c} like '#%'))`;
const norm = (s: string) => s.toLowerCase().replace(/^#/, "");
const count = (s: string) => [...s].length;

/** A value as a selector orders it: P1 is 1, a number is itself (written in decimal), nothing is 0 as in JavaScript; null for a word. */
const ordinal = (c: string) => {
  const digits = `substr(${c}, 1 + (${c} like '-%'))`;
  return `(case when ${isNumber(c)} then ${c} when lower(${c}) glob 'p[0-9]' then substr(${c}, 2) + 0 when ${c} = '' then 0
 when ${digits} glob '*[0-9]*' and ${digits} not glob '*[^0-9.]*' and ${digits} not glob '*.*.*' then ${c} + 0 end)`;
};

function moment(field: string, value: string): string {
  const ago = /^-(\d+)([hdw])$/.exec(value);
  if (ago) return `datetime('now', '-${Number(ago[1]) * (ago[2] === "w" ? 7 : 1)} ${ago[2] === "h" ? "hours" : "days"}')`;
  if (!/^\d{4}-/.test(value) || Number.isNaN(Date.parse(value))) throw new Error(`selector: ${field} is a time: compare it with a date (2026-12-01) or an age (-7d, -12h, -2w), not "${value}"`);
  return `datetime(${quote(value)})`;
}

function equal(field: string, c: string, set: boolean, value: string): string {
  const w = norm(value);
  // The last word of a path stands for it: `spec = lamp.test.ts`.
  const tail = !w.includes("/") && !PROSE.has(field);
  if (set) return !w || /\s/.test(w) ? "0" : `(instr(' ' || ${lower(c, w)} || ' ', ${quote(` ${w} `)}) > 0${tail ? ` or instr(${lower(c, w)} || ' ', ${quote(`/${w} `)}) > 0` : ""})`;
  if (TIME.test(field)) return DAY.test(value) ? `date(${c}) = ${quote(value)}` : `datetime(${c}) = ${moment(field, value)}`;
  const n = decimal(w);
  const text = `(${plain(c, w)} = ${quote(w)}${tail ? ` or substr(${lower(c, w)}, -${count(w) + 1}) = ${quote(`/${w}`)}` : ""})`;
  return n === undefined ? text : `(case when ${isNumber(c)} then ${c} = ${n} else ${text} end)`;
}

function sql(node: Node, cols: Columns): string {
  if (node.op === "step") {
    const steps = cols.steps ?? {};
    if (!Object.hasOwn(steps, node.to)) throw new Error(`no step "${node.to}" from here; the steps are ${Object.keys(steps).join(", ") || "none"}`);
    const step = steps[node.to]!();
    return `coalesce(${step.some(checked(node.where, step.to))}, 0)`;
  }
  if ("left" in node) return `(${sql(node.left, cols)} ${node.op} ${sql(node.right, cols)})`;
  if ("of" in node) return `not ${sql(node.of, cols)}`;
  const field = cols.aliases?.[node.field] ?? node.field;
  const set = !!cols.sets?.includes(field);
  const c = column(field);
  // A field that is not set matches nothing, and so `!=` anything: never null, which `not` would keep as null.
  const known = (test: string) => `coalesce(${test}, 0)`;
  if (node.op === "in") return known(`(${node.values.map((v) => equal(field, c, set, v)).join(" or ")})`);
  if (node.cmp === "=") return known(equal(field, c, set, node.value));
  if (node.cmp === "!=") return `not ${known(equal(field, c, set, node.value))}`;
  const w = norm(node.value);
  if (node.cmp === "~") return known(set && /\s/.test(w) ? "0" : set && !w ? `${c} <> ''` : `instr(${plain(c, w)}, ${quote(w)}) > 0`);
  if (set) throw new Error(`selector: ${node.field} holds several words, which have no order: use = or ~`);
  if (TIME.test(field)) return known(DAY.test(node.value) ? `date(${c}) ${node.cmp} ${quote(node.value)}` : `datetime(${c}) ${node.cmp} ${moment(field, node.value)}`);
  const n = ordinalOf(w);
  const words = `${plain(c, w)} ${node.cmp} ${quote(w)}`;
  return known(n === undefined ? words : `(case when ${ordinal(c)} is null then ${words} else ${ordinal(c)} ${node.cmp} ${n} end)`);
}

/** A selector as the condition of a `where`. A field the table lacks is an error that names the ones it has. */
export const selectorSql = (src: string, cols: Columns): string => checked(parseSelector(src, true), cols);

function checked(tree: Node, cols: Columns): string {
  unknownFields(fieldsOf(tree), [...cols.names, ...Object.keys(cols.aliases ?? {})]);
  return sql(tree, cols);
}
