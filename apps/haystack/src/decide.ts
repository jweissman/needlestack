// hs decide (NS-492): every open question that needs a person's ruling, in one list. Sources, in order: register items a
// person owns (direction items, or owner human) that are open or active; design docs whose status line says proposed;
// the bullets of "## Open" sections in design docs and decision records; untriaged notes, as one summary line.
// Reads only; `rule` plans the write for one question, and the command applies it with --apply.

import { dayOf, daysBetween } from "./calendar.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { HaystackConfig, RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { indexJob, indexZ, memoized, prefetch } from "./gitmemo.ts";
import { type Item } from "./register.ts";
import { staying, whileSame } from "./stays.ts";

export interface Question {
  /** D1, D2 … for this run. */
  id: string;
  kind: "item" | "design" | "open" | "notes";
  question: string;
  /** An item ID, or a doc path (a design doc's status) or `path:line` (an Open bullet), or "docs/notes.md". */
  where: string;
  age_days: number | null;
  /** Ids of open items this blocks, when known. */
  holds: string[];
  /** Nobody waits for it: a direction with no owner that holds nothing up (NS-731), or an open point of a document that no open item names (NS-757). */
  idle?: true;
}

const cut = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ageOf = (date: string | undefined, now: Date): number | null => {
  const age = date ? daysBetween(dayOf(date), dayOf(now)) : NaN;
  return Number.isNaN(age) ? null : Math.max(0, age);
};
export const dateIn = (path: string) => /(\d{4}-\d{2}-\d{2})/.exec(path.split("/").pop() ?? "")?.[1];

export const STATUS = /^([_*]*)Status:[*_]*\s*(?:proposed|draft)\b(?:\s+direction)?/i;
const OPEN_HEAD = /^#{1,6}\s+Open(?:\s+questions)?\s*$|^Open questions:\s*$/i;
const RULED = / — ruled \d{4}-\d{2}-\d{2}:/;

/** The first line, within the head of a doc, whose status says proposed (0-based), or -1. */
export function proposedLine(lines: string[]): number {
  return lines.slice(0, 20).findIndex((l) => STATUS.test(l));
}

export interface Bullet {
  /** 0-based line of the bullet's first line, and of its last. */
  start: number;
  end: number;
  text: string;
}

/** The unruled bullets under "## Open" / "Open questions:" headings; a section runs to the next heading or rule. */
export function openBullets(lines: string[]): Bullet[] {
  const out: Bullet[] = [];
  let inside = false;
  let cur: Bullet | undefined;
  const flush = () => {
    if (cur) out.push(cur);
    cur = undefined;
  };
  lines.forEach((l, i) => {
    if (OPEN_HEAD.test(l)) {
      flush();
      inside = true;
    } else if (inside && (/^#{1,6}\s/.test(l) || /^---+\s*$/.test(l))) {
      flush();
      inside = false;
    } else if (inside && /^\s{0,3}(?:[-*]|\d+\.)\s+\S/.test(l)) {
      flush();
      cur = { start: i, end: i, text: l.replace(/^\s*(?:[-*]|\d+\.)\s+/, "").trim() };
    } else if (inside && cur && /^\s+\S/.test(l)) {
      cur.end = i;
      cur.text += ` ${l.trim()}`;
    } else if (inside && !l.trim()) flush();
  });
  flush();
  return out.filter((b) => !RULED.test(b.text));
}

export const titleOf = (lines: string[], path: string) => (lines.find((l) => /^# /.test(l)) ?? `# ${path}`).replace(/^# /, "").replace(/\s*\(\d{4}-\d{2}-\d{2}\)\s*$/, "").trim();
const firstSentence = (t: string) => cut(/^(.*?[?.])(\s|$)/.exec(t)?.[1] ?? t);

export async function docs(root: string): Promise<{ path: string; lines: string[] }[]> {
  const out: { path: string; lines: string[] }[] = [];
  for (const dir of ["docs/design", "docs/decisions"]) {
    if (!existsSync(`${root}/${dir}`)) continue;
    for (const f of readdirSync(`${root}/${dir}`).filter((n) => n.endsWith(".md")).sort()) out.push({ path: `${dir}/${f}`, lines: (await Bun.file(`${root}/${dir}/${f}`).text()).split("\n") });
  }
  return out;
}

/**
 * The documents hs facts can speak of: those [facts] docs names, else design documents and decision records, else, where a repository has
 * neither folder, every Markdown file git holds but the register and the atlas (NS-730: Kyrie keeps its own in doc/, and no brief named one).
 */
export async function documents(root: string, config: HaystackConfig): Promise<{ path: string; lines: string[] }[]> {
  const paths = await documentPaths(root, config);
  if (!paths) return docs(root);
  const read = await Promise.all(paths.map(async (path) => ({ path, text: await Bun.file(`${root}/${path}`).text().catch(() => undefined) })));
  return read.flatMap(({ path, text }) => (text === undefined ? [] : [{ path, lines: text.split("\n") }]));
}

/** Where those are, in order; undefined where they are the design documents and decision records. */
async function documentPaths(root: string, config: HaystackConfig): Promise<string[] | undefined> {
  const named = config.facts?.docs;
  if (!named && ["docs/design", "docs/decisions"].some((d) => existsSync(`${root}/${d}`))) return undefined;
  const globs = (named ?? ["**/*.md"]).map((g) => new Bun.Glob(g));
  const own = new Set([...(config.register?.sources ?? []), config.atlas?.source]);
  await prefetch(root, indexJob);
  return [...new Set(indexZ(root).map(([p]) => p))].filter((p) => !own.has(p) && globs.some((g) => g.match(p))).sort();
}

const digit = (c: number) => c >= 48 && c <= 57;
const letter = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
/** Every word that is shaped like an id, once each, as /[A-Za-z]\w*-\d+/g finds them; looked for from the dash, since a text has fewer of those than of words (NS-1022). */
export function idsNamed(text: string): string[] {
  const out = new Set<string>();
  for (let dash = text.indexOf("-"); dash >= 0; dash = text.indexOf("-", dash + 1)) {
    if (!digit(text.charCodeAt(dash + 1))) continue;
    let from = -1;
    for (let at = dash - 1, c = 0; at >= 0 && (letter((c = text.charCodeAt(at))) || digit(c) || c === 95); at--) if (letter(c)) from = at;
    if (from < 0) continue;
    let end = dash + 2;
    while (digit(text.charCodeAt(end))) end++;
    out.add(text.slice(from, end));
  }
  return [...out];
}

/** Each document as the facts have it. Once in a command: it is read while git is still walking the files, and used after (NS-1022). */
export const documentFacts = (root: string, config: HaystackConfig) =>
  memoized(root, "documents", async () => {
    const paths = staying() ? await documentPaths(root, config) : undefined;
    if (!paths) return (await documents(root, config)).map(({ path, lines }) => factsIn(path, lines));
    // Kept each by its own file (NS-1078): one that was edited is read again, and the others are not.
    return paths.flatMap((path) => whileSame(`document\0${root}/${path}`, [`${root}/${path}`], () => (existsSync(`${root}/${path}`) ? [factsIn(path, readFileSync(`${root}/${path}`, "utf8").split("\n"))] : [])));
  });
const factsIn = (path: string, lines: string[]) => {
  const text = lines.join("\n");
  return { path, title: titleOf(lines, path), date: dateIn(path), proposed: proposedLine(lines) >= 0, names: idsNamed(text), text };
};

/** What a person must rule on, in source order; what nobody waits for comes last. Reads only. */
export async function questions(root: string, _config: RegisterConfig, items: Item[], notes: { at: string; triaged?: string }[], now = new Date()): Promise<Question[]> {
  const qs: Omit<Question, "id">[] = [];
  const waiting = new Map<string, Set<string>>(); // looked up once for each question, so gone through once for all
  for (const i of items) if (i.state !== "closed") for (const n of i.needs) waiting.set(n, (waiting.get(n) ?? new Set()).add(i.id));
  const blocked = (id: string) => [...(waiting.get(id) ?? [])];
  for (const i of items) {
    if (i.kind === "initiative" || (i.state !== "open" && i.state !== "active")) continue;
    if (i.kind !== "direction" && i.owner !== "human") continue;
    const holds = blocked(i.id);
    qs.push({ kind: "item", question: cut(i.what), where: i.id, age_days: ageOf(i.since, now), holds, ...(i.owner === "human" || holds.length ? {} : { idle: true as const }) });
  }
  const all = await docs(root);
  const cites = (path: string) => {
    const base = path.split("/").pop()!.replace(/\.md$/, "");
    return items.filter((i) => i.state !== "closed" && i.what.includes(base)).map((i) => i.id);
  };
  for (const d of all) {
    if (!d.path.startsWith("docs/design/") || proposedLine(d.lines) < 0) continue;
    qs.push({ kind: "design", question: `accept ${titleOf(d.lines, d.path)}?`, where: d.path, age_days: ageOf(dateIn(d.path), now), holds: cites(d.path) });
  }
  for (const d of all)
    for (const b of openBullets(d.lines)) {
      const holds = cites(d.path);
      qs.push({ kind: "open", question: firstSentence(b.text), where: `${d.path}:${b.start + 1}`, age_days: ageOf(dateIn(d.path), now), holds, ...(holds.length ? {} : { idle: true as const }) });
    }
  const raw = notes.filter((n) => !n.triaged);
  if (raw.length) {
    const oldest = raw.map((n) => n.at).sort()[0];
    qs.push({ kind: "notes", question: `${raw.length} note${raw.length === 1 ? "" : "s"} to triage: hs notes`, where: "hs notes", age_days: ageOf(oldest, now), holds: [] });
  }
  // The idle ones last, so that the others keep their numbers.
  return [...qs.filter((q) => !q.idle), ...qs.filter((q) => q.idle)].map((q, k) => ({ id: `D${k + 1}`, ...q }));
}

/**
 * What waits for a person's ruling: the one answer (NS-757), which hs decide lists, the table `question` holds, and hs next, news, attention
 * and stats count. A question waits when a person owns it, open work needs it or names its document, a design asks to be accepted, or notes lie untriaged.
 */
export async function awaiting(root: string, config: RegisterConfig | undefined, items: Item[], now = new Date()): Promise<Question[]> {
  const { readNotes } = await import("./notes.ts");
  return (await questions(root, config ?? {}, items, await readNotes(root, config ?? {}), now)).filter((q) => !q.idle);
}

/** Which question a word names: D3, an item ID, a doc path (its status question), or `path:line` (a bullet). */
export function find(qs: Question[], word: string): Question | undefined {
  const w = word.replace(/^\.\//, "");
  return qs.find((q) => q.id.toLowerCase() === w.toLowerCase() || q.where.toLowerCase() === w.toLowerCase()) ?? qs.find((q) => q.kind === "open" && q.where.startsWith(`${w}:`) && qs.filter((x) => x.where.startsWith(`${w}:`)).length === 1);
}

export interface FileRuling {
  path: string;
  next: string;
  description: string;
}

/** The doc rewritten for a ruling: the status line says accepted, or the Open bullet carries the ruling. Nothing is written here. */
export async function ruleDoc(root: string, q: Question, ruling: string, now = new Date()): Promise<FileRuling> {
  const date = dayOf(now);
  const text = ruling.replace(/\s+/g, " ").trim();
  const path = q.where.replace(/:\d+$/, "");
  const lines = (await Bun.file(`${root}/${path}`).text()).split("\n");
  if (q.kind === "design") {
    const at = proposedLine(lines);
    if (at < 0) throw new Error(`${path} no longer says Status: proposed`);
    const line = lines[at]!;
    const m = STATUS.exec(line)!;
    const rest = line.slice(m[0].length);
    const said = rest.startsWith(".") ? text.replace(/\.$/, "") : text;
    lines[at] = `${m[1]}Status: accepted (ruling, ${date}): ${said}${rest}`;
    return { path, next: lines.join("\n"), description: `${path}:${at + 1}: Status: proposed → Status: accepted (ruling, ${date}): ${text}` };
  }
  const want = Number(/:(\d+)$/.exec(q.where)?.[1]);
  const b = openBullets(lines).find((x) => x.start + 1 === want);
  if (!b) throw new Error(`${q.where} is not an open question any more`);
  lines[b.end] = `${lines[b.end]!.replace(/\s+$/, "")} — ruled ${date}: ${text}`;
  return { path, next: lines.join("\n"), description: `${path}:${b.end + 1}: appended " — ruled ${date}: ${text}"` };
}
