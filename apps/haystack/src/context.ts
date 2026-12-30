// The brief before work (NS-366): hs context ITEM|PATH|WORDS. It chooses one of three questions of the facts
// (context-reports.ts), asks it once, and groups the rows by part. Every row carries its source, and the answer names the
// question itself, so what it says can be opened and checked.

import { asked, report, type Value } from "./asking.ts";
import type { RunContext } from "./run-context.ts";
import { clause, draw, wrap, type Surface } from "./frame.ts";
import { gitRaw } from "./git.ts";
import { trunkOf, trunkRefJob } from "./git-trunk.ts";
import { indexJob, indexZ, memoScope, prefetch, snapshotScope, statusJob } from "./gitmemo.ts";
import { leading } from "./item-history.ts";
import { laneHere, readLanes, trunkTip } from "./lanes.ts";
import { readRegister } from "./register.ts";
import { termsOf } from "./terms.ts";

export interface Part {
  part: string;
  /** How many rows the part has; `rows` holds the first of them. */
  whole: number;
  rows: { id: string; says: string; source: string }[];
}
export interface Context {
  schema: 1;
  about: "item" | "path" | "words";
  subject: string;
  /** The command that asks the same question. */
  asks: string;
  parts: Part[];
  notes: string[];
}

/** The item worked on here: the one this lane was made for, else the first one a commit ahead of the trunk leads with. */
export async function itemHere(ctx: RunContext): Promise<string | undefined> {
  const here = await laneHere(ctx.root);
  const items = new Set((await readRegister(ctx.root, ctx.config.register)).items.map((i) => i.id));
  const ahead = gitRaw(ctx.root, "log", "--format=%s", `${trunkTip(ctx.root, ctx.config.land?.trunk)}..HEAD`) ?? "";
  return [here && (await readLanes(ctx.root)).find((l) => l.id === here)?.item, ...ahead.split("\n").flatMap(leading)].find((i) => i && items.has(i));
}

/** What the words after hs context are: one item's id, one committed file or folder, or words to look for. */
async function subjectOf(ctx: RunContext, words: string[]): Promise<{ about: Context["about"]; subject: string; params: Record<string, Value>; notes: string[] }> {
  const only = words.length === 1 ? words[0]!.trim() : "";
  const notes: string[] = [];
  if (only) {
    const item = (await readRegister(ctx.root, ctx.config.register)).items.find((i) => i.id.toLowerCase() === only.toLowerCase());
    if (item) return { about: "item", subject: item.id, params: { id: item.id }, notes };
    const path = only.replace(/^\.\//, "").replace(/\/+$/, "");
    await prefetch(ctx.root, indexJob);
    if (path && indexZ(ctx.root).some(([p]) => p === path || p.startsWith(`${path}/`))) return { about: "path", subject: path, params: { path }, notes };
    if (/^[A-Za-z]\w*-\d+$/.test(only)) throw new Error(`no item ${only} in the register (hs context takes an item, a committed path, or words)`);
    if (only.includes("/")) notes.push(`no committed file or folder ${only}: read as words`);
  }
  const subject = words.join(" ");
  const terms = termsOf(subject);
  if (!terms.length) throw new Error(`nothing to look for in "${subject}": give words of three letters or more that say what it is about`);
  return { about: "words", subject, params: { words: JSON.stringify(terms) }, notes };
}

const quoted = (v: Value) => (/^[\w./:-]+$/.test(String(v)) ? String(v) : `'${String(v).replaceAll("'", "'\\''")}'`);

/** The brief for these words; undefined where hs keeps no history (no git repository). */
export const contextOf = (...given: Parameters<typeof brief>): ReturnType<typeof brief> => snapshotScope(() => memoScope(() => brief(...given)));
async function brief(ctx: RunContext, words: string[], top?: number): Promise<Context | undefined> {
  // Every brief needs these, whatever the words turn out to be: git starts on them while that is found out (NS-787).
  void prefetch(ctx.root, { ...statusJob, ...indexJob, ...trunkRefJob(trunkOf(ctx.root, ctx.config.land?.trunk)) });
  const { about, subject, params, notes } = await subjectOf(ctx, words);
  const name = `context-${about}`;
  const given = { ...params, ...(top === undefined ? {} : { top }) };
  const q = report(ctx, name, given);
  const a = await asked(ctx, q.sql, q.params, q.about);
  if (!a) return undefined;
  const parts: Part[] = [];
  for (const r of a.rows as { part: string; id: string; says: string; source: string; whole: number }[]) {
    if (parts.at(-1)?.part !== r.part) parts.push({ part: r.part, whole: r.whole, rows: [] });
    parts.at(-1)!.rows.push({ id: r.id, says: r.says, source: r.source });
  }
  return { schema: 1, about, subject, asks: `hs facts report ${name} ${Object.entries(given).map(([k, v]) => `${k}=${quoted(v)}`).join(" ")}`, parts, notes: [...notes, ...a.notes] };
}

/** A page is what a terminal shows at once, and what a pipe is given unless it asks for more. */
const PAGE = { lines: 24, columns: 100 };
/** A list of names says nothing of each: it is one run of them, and not a row for each. */
const NAMES = /^(imports|imported by)$/;

/**
 * The brief on one page (NS-1000): each part's name in the margin and how many rows it has in all, then as many of them as the page has room for, shared out evenly.
 * With `whole` (--top), every row that was asked for, uncut. A row keeps its source either way.
 */
export function renderContext(c: Context, on: Surface = {}, whole = false): string {
  const wide = (whole ? on.columns : (on.columns ?? PAGE.columns)) ?? Infinity;
  const total = (p: Part) => `  ${p.whole} in all`;
  const margin = Math.max(8, ...c.parts.flatMap((p) => [p.part.length, p.whole > 1 ? total(p).length : 0])) + 2;
  const room = wide - margin - 2;
  // A pin's id is a slug of its claim, so its line starts with its spec.
  const row = (p: Part, r: Part["rows"][number]): string[] => {
    const spec = /^(pin|proof)$/.test(p.part);
    const [id, from] = [spec ? r.source : r.id, r.source && r.source !== r.id && !spec ? `  (${r.source})` : ""];
    const says = r.says.replace(/\s+/g, " ");
    // The item itself is said whole; what is around it, in a line each.
    if (c.about === "item" && p.part === "item") return wrap(`${id}  ${r.says}${from}`, room);
    if (whole) return wrap(`${id}  ${clause(says, 100)}${from}`, room);
    const left = room - Bun.stringWidth(id) - 2 - Bun.stringWidth(from);
    return [left < 12 ? `${id}${from}` : `${id}  ${clause(says, left)}${from}`];
  };
  /** The lines of a part that shows its first `most` rows, and how many rows are in them. */
  const drawn = (p: Part, most: number): { lines: string[]; rows: number } => {
    if (whole || !NAMES.test(p.part)) return { lines: p.rows.slice(0, most).flatMap((r) => row(p, r)), rows: Math.min(most, p.rows.length) };
    const lines = wrap(p.rows.map((r) => r.id), room).slice(0, 2);
    return { lines, rows: lines.join(" · ").split(" · ").length };
  };
  const notes = c.notes.map((n) => `· ${n}`);
  let most = whole ? Infinity : 8;
  // The heading, and the two lines that say how to see the rest.
  while (!whole && most > 2 && c.parts.reduce((n, p) => n + drawn(p, most).lines.length, notes.length + 3) > PAGE.lines) most--;
  const after: string[] = [];
  let more = 0;
  for (const p of c.parts) {
    const { lines: [first = "", ...rest], rows } = drawn(p, most);
    const cut = p.whole > rows;
    if (cut) more = Math.max(more, p.whole);
    after.push(`${p.part.padEnd(margin)}${first}`, ...(cut && !rest.length ? [""] : rest).map((l, i) => `${(cut && !i ? total(p) : "").padEnd(margin)}${l}`.trimEnd()));
  }
  // How to go on, where every report says it (NS-944). A command longer than the page is whole on its line.
  const ways = [...(more ? [`hs context ${c.subject} --top ${more}   every row`] : []), c.asks];
  after.push(...ways.map((w, i) => `${(i ? "" : "more").padEnd(margin)}${w}`), ...notes);
  return draw({ name: "CONTEXT", about: c.parts.length ? c.subject : `nothing here speaks of ${c.subject}`, aspects: [], after }, undefined, on);
}
