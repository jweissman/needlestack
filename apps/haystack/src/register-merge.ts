// The register merge driver (NS-95): a git merge driver that merges a register file by row id.
// `hs register merge BASE OURS THEIRS` writes the result to OURS and says whether it conflicted.
// A row is a line of a table that has an id column; everything else (headings, prose, table
// headers) is kept from OURS. Each side's change to a row is taken, and only a row both sides
// changed differently conflicts, with standard markers around that row alone.
// When THEIRS changed anything that is not a row, or the file has no tables, the driver does
// what git would have done: `git merge-file` over the whole text.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tables } from "./register-parse.ts";

export interface Merged {
  text: string;
  conflicts: string[];
  /** "rows": merged by id; "text": handed to git merge-file. */
  how: "rows" | "text";
}

interface Parsed {
  lines: string[];
  /** row line index → id */
  ids: Map<number, string>;
  /** id → row line */
  rows: Map<string, string>;
  /** false: a row without an id, or an id twice. */
  clean: boolean;
  /** Every line that is not a row, in order. */
  rest: string[];
  /** Table header line (and section) of each row's table, by row index. */
  tableOf: Map<number, { header: string; section: string; start: number; end: number }>;
}

const firstCell = (line: string, col: number): string => {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return (cells[col] ?? "").trim();
};

function parse(text: string): Parsed {
  const lines = text.split("\n");
  const p: Parsed = { lines, ids: new Map(), rows: new Map(), clean: true, rest: [], tableOf: new Map() };
  const rowAt = new Set<number>();
  for (const t of tables(text)) {
    const col = t.header.indexOf("id");
    for (let i = t.start + 2; i < t.end; i++) {
      const id = firstCell(lines[i]!, col);
      if (!id || p.rows.has(id)) p.clean = false;
      p.ids.set(i, id);
      p.rows.set(id, lines[i]!);
      p.tableOf.set(i, { header: lines[t.start]!, section: t.section, start: t.start, end: t.end });
      rowAt.add(i);
    }
  }
  p.rest = lines.filter((_, i) => !rowAt.has(i));
  return p;
}

/** The text git itself would produce: `git merge-file -p`, with the conflict labels git uses. */
function textMerge(base: string, ours: string, theirs: string): Merged {
  const dir = mkdtempSync(join(tmpdir(), "hs-merge-"));
  try {
    const [b, o, t] = ["base", "ours", "theirs"].map((n) => join(dir, n)) as [string, string, string];
    writeFileSync(b, base);
    writeFileSync(o, ours);
    writeFileSync(t, theirs);
    const r = Bun.spawnSync(["git", "merge-file", "-p", "-L", "ours", "-L", "base", "-L", "theirs", o, b, t], { stdout: "pipe", stderr: "pipe" });
    if (r.exitCode === null || r.exitCode > 127) throw new Error(`git merge-file: ${r.stderr.toString().trim()}`);
    return { text: r.stdout.toString(), conflicts: r.exitCode === 0 ? [] : ["(text)"], how: "text" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Merge by row id, else by text. Pure apart from the git call in the fallback. */
export function mergeRegister(base: string, ours: string, theirs: string): Merged {
  if (theirs === base) return { text: ours, conflicts: [], how: "rows" };
  const [b, o, t] = [parse(base), parse(ours), parse(theirs)];
  const usable = b.clean && o.clean && t.clean && o.rows.size > 0 && t.rest.join("\n") === b.rest.join("\n");
  if (!usable) return textMerge(base, ours, theirs);

  // What each row becomes. `undefined` is deleted.
  const outcome = new Map<string, string | undefined>();
  const conflicts: string[] = [];
  const clash = new Map<string, [string | undefined, string | undefined]>();
  for (const id of new Set([...b.rows.keys(), ...o.rows.keys(), ...t.rows.keys()])) {
    const [bl, ol, tl] = [b.rows.get(id), o.rows.get(id), t.rows.get(id)];
    if (tl === bl || ol === tl) outcome.set(id, ol);
    else if (ol === bl) outcome.set(id, tl);
    else {
      outcome.set(id, ol);
      clash.set(id, [ol, tl]);
      conflicts.push(id);
    }
  }

  const marked = ([ours, theirs]: [string | undefined, string | undefined]) => ["<<<<<<< ours", ...(ours === undefined ? [] : [ours]), "=======", ...(theirs === undefined ? [] : [theirs]), ">>>>>>> theirs"];

  // Start from OURS, row by row; then add THEIRS' new rows after the row that precedes them there, and with them the
  // rows OURS deleted and THEIRS changed: a conflict with no markers would be settled by the deletion, unseen.
  const out: string[][] = o.lines.map((line, i) => {
    const id = o.ids.get(i);
    if (id === undefined) return [line];
    const c = clash.get(id);
    if (c) return marked(c);
    const v = outcome.get(id);
    return v === undefined ? [] : [v];
  });
  const at = (id: string) => [...o.ids].find(([, x]) => x === id)?.[0];
  const placed = new Map<string, number>(); // id of a row added from THEIRS → the OURS line it follows
  const after = new Map<number, string[]>();
  const tail = (line: number, rows: string[]) => after.set(line, [...(after.get(line) ?? []), ...rows]);
  for (const [i, id] of t.ids) {
    const gone = o.rows.has(id) ? undefined : clash.get(id);
    if (!gone && (o.rows.has(id) || b.rows.has(id) || outcome.get(id) === undefined)) continue;
    const here = t.tableOf.get(i)!;
    const prev = [...t.ids].filter(([j]) => j < i && j > here.start + 1 && j < here.end).map(([, x]) => x).at(-1);
    let line = prev === undefined ? undefined : (placed.get(prev) ?? at(prev));
    if (line === undefined) {
      // No neighbour that OURS has: the start of the table with that header, else the end of the last table.
      const tb = tables(ours);
      const target = tb.find((x) => o.lines[x.start] === here.header && x.section === here.section) ?? tb.find((x) => o.lines[x.start] === here.header) ?? tb.at(-1)!;
      line = prev === undefined ? target.start + 1 : target.end - 1;
    }
    // Rows OURS added right there come first: a row only THEIRS has goes after them.
    while (prev !== undefined && !placed.has(prev) && o.ids.has(line + 1) && !b.rows.has(o.ids.get(line + 1)!)) line++;
    tail(line, gone ? marked(gone) : [outcome.get(id)!]);
    placed.set(id, line);
  }
  // Rows added after the same line keep THEIRS' order; a row placed after another new row follows it.
  const text = out.map((chunk, i) => (after.has(i) ? [...chunk, ...after.get(i)!] : chunk)).flat().join("\n");
  return { text, conflicts, how: "rows" };
}

/** hs register merge BASE OURS THEIRS: git runs it with %O %A %B; the answer replaces OURS. 0 merged, 1 conflicts. */
export async function registerMerge(basePath: string, oursPath: string, theirsPath: string): Promise<number> {
  const [base, ours, theirs] = await Promise.all([basePath, oursPath, theirsPath].map((p) => Bun.file(p).text()));
  const m = mergeRegister(base!, ours!, theirs!);
  if (m.text !== ours) await Bun.write(oursPath, m.text);
  return m.conflicts.length ? 1 : 0;
}

// NS-560: the same driver for JSON sources. Objects merge key by key, arrays whose elements all have an `id` merge by id, and any
// other value is a leaf: one side changed it, take it; both changed it differently, a conflict naming the path (ours stays).
// Ratchet mode (a baseline file; numbers only): a side that weakened a number below the base is refused, and when both moved it the stricter wins. `strict` is "lower" (violations, errors) or "higher" (coverage) for what is stricter.
// A record that has a `direction` of its own, "min" (it only falls) or "max" (it only rises), is judged by that, whatever `strict` says (NS-828).
// `bar` is the file as the trunk has it (NS-826): a number weaker than the base but no weaker than the bar is no weakening. The trunk ruled it, or the
// branch gives back part of what it had itself tightened. In a rebase the base is the branch's own parent, which says neither.
type J = unknown;
const isObj = (v: J): v is Record<string, J> => !!v && typeof v === "object" && !Array.isArray(v);
const keyed = (v: J): v is Record<string, J>[] => Array.isArray(v) && v.every((x) => isObj(x) && x.id !== undefined);

export function mergeJson(base: J, ours: J, theirs: J, strict?: "lower" | "higher", bar?: { value: J }): { value: J; conflicts: string[] } {
  const conflicts: string[] = [];
  const same = (a: J, b: J) => JSON.stringify(a) === JSON.stringify(b);
  const DIRECTION = { min: "lower", max: "higher" } as const;
  const directionOf = (v: J) => (isObj(v) && Object.hasOwn(DIRECTION, String(v.direction)) ? DIRECTION[v.direction as "min"] : undefined);
  const go = (b: J, o: J, t: J, path: string, strict: "lower" | "higher" | undefined, main: J): J => {
    const worse = (x: number, y: number) => (strict === "lower" ? x > y : x < y);
    if (strict && typeof b === "number") {
      const side = [["ours", o], ["theirs", t]].find(([, v]) => typeof v === "number" && worse(v, b) && !(bar && (typeof main !== "number" || !worse(v, main))));
      if (side) {
        conflicts.push(`${path}: ${side[0]} weakened it from ${b} to ${side[1]} (${strict} is stricter${typeof main === "number" ? `; the bar is ${main}` : ""}): a weakened value is refused`);
        return o;
      }
    }
    // A ledger's records are looked into even where one side left them alone: the numbers in the other's are still judged.
    const within = strict && ((isObj(o) && isObj(t)) || (keyed(o) && keyed(t)));
    if (!within && (same(o, t) || same(b, t))) return o;
    if (!within && same(b, o)) return t;
    if (strict && typeof o === "number" && typeof t === "number") return worse(o, t) ? t : o;
    if (isObj(o) && isObj(t)) {
      const bb = isObj(b) ? b : {};
      const own = strict && [b, o, t].map(directionOf).filter((d) => d !== undefined);
      if (own && new Set(own).size > 1) return conflicts.push(`${path}: its direction differs between the sides`), o;
      const mm = isObj(main) ? main : {};
      const out: Record<string, J> = {};
      for (const k of new Set([...Object.keys(o), ...Object.keys(t)])) {
        const v = go(bb[k], o[k], t[k], path ? `${path}.${k}` : k, own?.[0] ?? strict, mm[k]);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    if (keyed(o) && keyed(t) && (b === undefined || keyed(b))) {
      const ids = (a: Record<string, J>[]) => new Map<string, J>(a.map((x) => [String(x.id), x]));
      const [bm, om, tm, mm] = [ids(keyed(b) ? b : []), ids(o), ids(t), ids(keyed(main) ? main : [])];
      const out: J[] = [];
      for (const id of new Set([...om.keys(), ...tm.keys()])) {
        const v = go(bm.get(id), om.get(id), tm.get(id), `${path}[${id}]`, strict, mm.get(id));
        if (v !== undefined) out.push(v);
      }
      return out;
    }
    conflicts.push(`${path || "(root)"}: both sides changed it`);
    return o;
  };
  return { value: go(base, ours, theirs, "", strict, bar?.value), conflicts };
}

/** A file, or a file as git has it at a revision: origin/main:ratchets.json. */
async function barAt(at: string): Promise<J> {
  if (await Bun.file(at).exists()) return JSON.parse(await Bun.file(at).text()) as J;
  const r = Bun.spawnSync(["git", "show", at], { stdin: "ignore", stderr: "ignore" });
  if (r.exitCode !== 0) throw new Error(`--bar ${at}: no such file, and git has none by that name (REVISION:PATH)`);
  return JSON.parse(r.stdout.toString()) as J;
}

/** hs register merge --json [--ratchet lower|higher [--bar FILE|REVISION:PATH]] BASE OURS THEIRS: JSON as the file had it (2 spaces, final newline). */
export async function jsonMerge(basePath: string, oursPath: string, theirsPath: string, strict?: string, bar?: string): Promise<number> {
  if (strict !== undefined && strict !== "lower" && strict !== "higher") throw new Error("--ratchet lower|higher: which direction is stricter");
  if (bar !== undefined && strict === undefined) throw new Error("--bar says what a ratchet may not fall below: it goes with --ratchet lower|higher");
  const [b, o, t] = await Promise.all([basePath, oursPath, theirsPath].map(async (p) => JSON.parse(await Bun.file(p).text()) as J));
  const m = mergeJson(b, o, t, strict, bar === undefined ? undefined : { value: await barAt(bar) });
  await Bun.write(oursPath, `${JSON.stringify(m.value, null, 2)}\n`);
  for (const c of m.conflicts) console.error(`hs register merge: ${c}`);
  return m.conflicts.length ? 1 : 0;
}
