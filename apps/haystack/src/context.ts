// The brief before work (NS-366): hs context ITEM|PATH|WORDS. It chooses one of three questions of the facts
// (context-reports.ts), asks it once, and groups the rows by part. Every row carries its source, and the answer names the
// question itself, so what it says can be opened and checked.

import { asked, report, type Value } from "./asking.ts";
import type { RunContext } from "./run-context.ts";
import { clause, draw, wrap, type Surface } from "./frame.ts";
import { gitRaw } from "./git.ts";
import { trunkOf, trunkRefJob } from "./git-trunk.ts";
import { indexJob, indexZ, memoScope, prefetch, statusJob } from "./gitmemo.ts";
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
export const contextOf = (...given: Parameters<typeof brief>): ReturnType<typeof brief> => memoScope(() => brief(...given));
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

/** The brief, in the frame: each part under its name, a row a line, and where each comes from. */
export function renderContext(c: Context, on: Surface = {}): string {
  const after: string[] = [];
  for (const p of c.parts) {
    after.push(p.part);
    // The subject itself is said whole; what is around it, in a line each.
    // A pin's id is a slug of its claim, so its line starts with its spec.
    const spec = /^(pin|proof)$/.test(p.part);
    for (const r of p.rows) {
      const says = c.about === "item" && p.part === "item" ? r.says : clause(r.says.replace(/\s+/g, " "), 100);
      // A long row goes on further in than the next one starts.
      const [first, ...rest] = wrap(`${spec ? r.source : r.id}  ${says}${r.source && r.source !== r.id && !spec ? `  (${r.source})` : ""}`, on.columns ? on.columns - 8 : Infinity);
      after.push(`  ${first}`, ...rest.map((l) => `      ${l}`));
    }
    // The question brought only the first of them.
    if (p.whole > p.rows.length) after.push(`  … ${p.whole - p.rows.length} more: hs context ${c.subject} --top ${p.whole}`);
  }
  after.push(...c.notes.map((n) => `· ${n}`), `· asked: ${c.asks}`);
  return draw({ name: "CONTEXT", about: c.parts.length ? c.subject : `nothing here speaks of ${c.subject}`, aspects: [], after }, undefined, on);
}
