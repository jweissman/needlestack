// The register: Markdown tables are the database, git is its history. Haystack
// parses them (bronze), normalizes them (silver) and judges them (gold) without
// ever writing a derived value back as a second source of truth.
//
// Generalized from the Kyrie haystack: any Markdown table whose header has an
// `id` column is part of the register. Column names are matched loosely so a
// repository can keep its own words (status/state, title/what, priority/pri).

import { dayOf } from "./calendar.ts";
import { counted, snap } from "./gitmemo.ts";
import { Glob } from "bun";
import { parseSelector, selector } from "../../../packages/lang/src/select.ts";
import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";

/**
 * Words repositories already use for the four states. A register keeps its own words ("fixed (2026-11-20)",
 * "wontfix", "in progress"); Haystack reads them as one of the four and shows them as written. `[register] states`
 * may add words: `states = { closed = ["shipped"], held = ["parked"] }`. A plain list (the older form) names states
 * that are allowed as they are.
 */
export const STATE_WORDS: Record<string, string[]> = {
  open: ["open", "new", "todo", "to do", "triage", "backlog", "reopened", "ready", "wanted", "proposed"],
  active: ["active", "in progress", "in-progress", "doing", "wip", "started", "review", "in review"],
  held: ["held", "blocked", "on hold", "parked", "deferred", "later", "waiting", "paused", "someday"],
  closed: ["closed", "fixed", "done", "resolved", "shipped", "merged", "wontfix", "won't fix", "wont fix", "duplicate", "invalid", "obsolete", "cancelled", "canceled", "met", "released", "migrated", "moved", "superseded"],
};

/** The repository's own words for each state, from [register] states plus the common ones. */
export function stateWords(config: RegisterConfig = {}): Record<string, string[]> {
  const words: Record<string, string[]> = Object.fromEntries(Object.entries(STATE_WORDS).map(([k, v]) => [k, [...v]]));
  const declared = config.states;
  if (Array.isArray(declared)) {
    // The older form: each listed state is allowed as written; one that is not a known word is its own state.
    for (const s of declared) if (!stateOf(s, words)) (words[s] ??= []).push(s);
  } else if (declared) {
    // The repository's words come first: the first word for a state is the one Haystack writes.
    for (const [state, list] of Object.entries(declared)) words[state] = [...list.map((w) => w.toLowerCase()), ...(words[state] ?? []).filter((w) => !list.includes(w))];
  }
  return words;
}

/** A closure disposition a word names ("won't fix" → wontfix), or undefined. */
export function dispositionWord(word: string): string | undefined {
  const w = word.trim().toLowerCase();
  if (w === "delivered" || w === "duplicate" || w === "wontfix" || w === "superseded") return w;
  if (w === "won't fix" || w === "wont fix" || w === "invalid" || w === "obsolete" || w === "cancelled" || w === "canceled") return "wontfix";
  return undefined;
}

/**
 * What a reason or narrative says about how an item closed, only when it opens with it: "duplicate of NS-12",
 * "wontfix: not our bug", "superseded by NS-9". `of` is the item it names, for duplicates and supersessions.
 */
export function dispositionOfReason(text: string): { disposition: string; of?: string } | undefined {
  const t = text.trim().toLowerCase();
  const named = /^(duplicate of|superseded by)\s+([^\s,;:]+)/.exec(t);
  if (named) return { disposition: named[1] === "duplicate of" ? "duplicate" : "superseded", of: named[2]!.replace(/\.$/, "") };
  if (/^(wontfix|won't fix|wont fix)(?![\w'])/.test(t)) return { disposition: "wontfix" };
  return undefined;
}

/** Whether nobody has this item: no owner written, or a dash. The one rule for every report that counts such work (NS-757). */
export const ownerless = (i: Pick<Item, "owner">): boolean => /^(—|-)?$/.test(i.owner?.trim() ?? "");

/**
 * The one answer to "was it delivered?" (NS-426): a closed item whose source does not say it was dropped. A bare closed
 * row counts as delivered work; duplicate, wontfix and superseded rows are closed and not delivered.
 */
export const isDelivered = (i: Pick<Item, "state" | "disposition">) => i.state === "closed" && (!i.disposition || i.disposition === "delivered");
/** Closed, and the source says it was not delivered (a duplicate, a wontfix, superseded). */
export const closedNotDelivered = (i: Pick<Item, "state" | "disposition">) => i.state === "closed" && !isDelivered(i);

/**
 * Refuses a closure that contradicts itself (NS-426): a duplicate of itself, or a duplicate/wontfix/superseded reason
 * on an item that is not being closed. Pure; nothing is written.
 */
export function checkClosure(id: string, state: string, reason: string | undefined, words: Record<string, string[]> = stateWords()): void {
  const said = reason ? dispositionOfReason(reason) : undefined;
  if (!said) return;
  if (said.of && said.of.toLowerCase() === id.toLowerCase()) throw new Error(`${id} cannot be ${said.disposition === "duplicate" ? "a duplicate of" : "superseded by"} itself: name the other item (--duplicate-of ID)`);
  if (stateOf(state, words) !== "closed") throw new Error(`${id}: "${reason}" says why an item is closed, but the state is ${state}: close it (--state closed), or leave the reason out`);
}

/** Which state a word means ("fixed" → closed), or undefined when nobody said. */
export function stateOf(word: string, words: Record<string, string[]>): string | undefined {
  const w = word.trim().toLowerCase();
  for (const [state, list] of Object.entries(words)) if (state === w || list.includes(w)) return state;
  return undefined;
}

/**
 * The state at the front of a narrative status cell. Existing registers often keep evidence and history in the same
 * cell: `open (2026-12-03): acceptance: …`, `fixed: proved by …`, or `open · progress: …`. Bronze stays whole;
 * silver takes the leading word only when punctuation makes the boundary unambiguous.
 */
export function leadingState(text: string, words: Record<string, string[]>): { state: string; said: string } | undefined {
  const normalized = text.trim().toLowerCase().replace(/^[*_]+/, "");
  const candidates = candidatesOf(words);
  for (const candidate of candidates) {
    if (normalized === candidate.said) return candidate;
    if (!normalized.startsWith(candidate.said)) continue;
    const rest = normalized.slice(candidate.said.length);
    // Markdown emphasis may close after the word. Mere whitespace does not count: `open risk` is still an unknown
    // repository word rather than silently becoming open.
    if (/^[*_]*\s*(?:\(|:|·|—|–)/.test(rest)) return candidate;
  }
  return undefined;
}

// The words, longest first, once per vocabulary rather than once per cell (NS-325).
const CANDIDATES = new WeakMap<Record<string, string[]>, { state: string; said: string }[]>();
function candidatesOf(words: Record<string, string[]>) {
  let c = CANDIDATES.get(words);
  if (!c) CANDIDATES.set(words, (c = Object.entries(words).flatMap(([state, list]) => [state, ...list].map((said) => ({ state, said }))).sort((a, b) => b.said.length - a.said.length)));
  return c;
}

/** Edit distance, for near misses ("opne", "stauts"). */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/**
 * Whether two words are within `max` edits: the length difference bounds the distance from below, so a long cell
 * (a register whose state column holds a paragraph) costs nothing to rule out (NS-320: 18 s of a cold stats on Kyrie).
 */
export const within = (a: string, b: string, max: number): boolean => Math.abs(a.length - b.length) <= max && distance(a, b) <= max;

/** The states this register can hold: the four, plus any the older list form declared. */
export const statesOf = (config: RegisterConfig = {}) => Object.keys(stateWords(config));
export const DEFAULT_KINDS = ["initiative", "defect", "requirement", "direction", "support", "feature", "debt"];

/** Bronze: one authored row, exactly as written, with its source location. */
export interface RegisterRow {
  source: string;
  line: number;
  section: string;
  cells: Record<string, string>;
  /** How the row is written (NS-218); a table row when absent. */
  shape?: "table" | "checklist" | "heading" | "frontmatter";
  /** Where to point a reader when `source:line` is not a place (a provider's item has an index): its own file and line. */
  at?: string;
  /** For heading and front-matter shapes: the line each field is written on, by its own name. */
  fields?: Record<string, number>;
  /** For heading and front-matter shapes: the line after which a new field goes. */
  end?: number;
}

/** Silver: a normalized item. */
/**
 * The populations every view counts, named the same way everywhere (NS-148). "Work items" are items that are not
 * initiatives; "defects and friction" are work items of those two kinds. A view that counts anything else says rows.
 */
export const isWork = (i: Pick<Item, "kind">) => i.kind !== "initiative";
export const DEFECT_KINDS = ["defect", "friction"];
export const isDefect = (i: Pick<Item, "kind">) => DEFECT_KINDS.includes(i.kind);
/** "3 open defects and friction", "1 open defect or friction", "no open defects or friction". */
export const defectsLabel = (n: number, open = "open ") => (n ? `${n} ${open}${n === 1 ? "defect or friction" : "defects and friction"}` : `no ${open}defects or friction`);

export interface Item {
  id: string;
  what: string;
  kind: string;
  /** One of the states (open, active, held, closed), read from the repository's word. */
  state: string;
  /** The repository's own word for the state, when it is not the state's name ("fixed", "wontfix"). */
  said?: string;
  /**
   * Why a closed item is closed, where the source says (NS-426): delivered, duplicate, wontfix or superseded, from a
   * disposition column, the repository's word ("wontfix"), or a reason that opens the state cell ("closed: duplicate of
   * NS-12"). A bare closed row has none: closed, and nothing invented about delivery.
   */
  disposition?: string;
  /** The date the state cell carries ("open (2026-11-02)"), when it carries one. */
  since?: string;
  pri: string;
  capability?: string;
  /** The initiative (a register item of kind "initiative") this belongs to. */
  initiative?: string;
  /** Ids that must be closed first. */
  needs: string[];
  /** "agent" when a coding agent may take it unattended; "human" when it needs a decision. */
  owner?: string;
  /** Optional: S0-S3 or critical/major/minor/trivial. Defaults to priority. */
  severity?: string;
  /** Optional: high/medium/low or a number. Defaults to what the item blocks and touches. */
  impact?: string;
  /** Hashtags written in the item (`#parser #syntax`), in the order written: its place in a projected atlas. */
  tags?: string[];
  /** `FILE › TEST` that proves it, from a proof, test or spec column. */
  proof?: string;
  section: string;
  source: string;
  line: number;
}

/**
 * An item's fields in one order, whatever order its table's columns came in, so every implementation prints an item
 * byte for byte the same (hsr's Item declares the same order; scripts/parity.ts --porcelain compares the bytes).
 */
export const ITEM_ORDER = ["id", "what", "kind", "state", "pri", "section", "source", "capability", "initiative", "owner", "severity", "impact", "proof", "said", "disposition", "since", "needs", "tags", "line"] as const;
export function inOrder(item: Item): Item {
  const out: Record<string, unknown> = {};
  for (const k of ITEM_ORDER) if (item[k] !== undefined) out[k] = item[k];
  return out as unknown as Item;
}

/** The fields an item can have, as a selector reads them: the register's columns, and the ones worked out. */
export const ITEM_FIELDS = [...ITEM_ORDER, "facet", "tag", "issue", "stream", "epic"] as const;

const KNOWN = [...ITEM_FIELDS];

/**
 * A selector over items: an unknown field is an error. A stream's own `where` may not use `stream` or `epic`, nor an
 * epic's: both are worked out from selectors, so one inside a selector would recurse.
 */
export function itemSelector(src: string, o: { inStream?: boolean; inEpic?: boolean } = {}): (get: (field: string) => string | string[] | undefined) => boolean {
  const inside = o.inStream ? "stream" : o.inEpic ? "epic" : undefined;
  const known = inside ? KNOWN.filter((f) => f !== "stream" && f !== "epic") : KNOWN;
  try {
    return selector(src, known);
  } catch (e) {
    const bad = inside && /no field "(stream|epic)"/.exec((e as Error).message)?.[1];
    if (bad) throw new Error(`selector: a ${inside}'s where cannot use "${bad}" (streams and epics are what selectors pick, not what they read): "${src}"`);
    // Asked of the register alone, which has no other tables: the same words, where they are answered (NS-972).
    if (!inside && steps(src)) throw new Error(`selector: only the tables of facts take a step to another: hs facts item --where '${src}'`);
    throw e;
  }
}

/** Whether these words are a selector that steps to another table. */
function steps(src: string): boolean {
  const has = (n: ReturnType<typeof parseSelector>): boolean => n.op === "step" || ("left" in n ? has(n.left) || has(n.right) : "of" in n && has(n.of));
  try {
    return has(parseSelector(src, true));
  } catch {
    return false;
  }
}

/** Hashtags in text, in order: `#parser`, `#error-messages`; never `#14` (an issue number) or a URL fragment. */
export function hashtags(text: string): string[] {
  return [...text.matchAll(/(?:^|[\s(])#([A-Za-z][\w-]*)/g)].map((m) => m[1]!.toLowerCase());
}

/** The GitHub issues an item came from (NS-457): each `issue #14` its words name. */
export const issuesIn = (what: string): string[] => [...new Set([...what.matchAll(/\bissue #(\d+)/gi)].map((m) => m[1]!))];

/** A configured source that held items once and cannot be read now (NS-421): what is missing, and how to restore it. */
export interface PartialSource {
  source: string;
  why: "missing" | "unreadable";
  restore: string;
}

export interface RegisterFacts {
  items: Item[];
  faults: string[];
  /** Sources that were committed and cannot be read: the items are partial, so an absence is not known. A never-created source is not here. */
  partial: PartialSource[];
  /** Everything that was not read, a provider that gave nothing among it, each with what brings it. While there is any, an id not found here may be taken there. */
  unread: { source: string; why: string; restore: string }[];
}

/** The item with this id, or undefined where the whole register was read and has none. Throws where some of it was not read and none is here. */
export function lookFor(facts: RegisterFacts, id: string): Item | undefined {
  const item = facts.items.find((i) => i.id === id);
  if (!item && facts.unread.length) throw new Error(`whether there is an item ${id} is not known: ${unreadWords(facts)}`);
  return item;
}
const unreadWords = (facts: RegisterFacts): string => facts.unread.map((u) => `${u.source} ${u.why} (${u.restore})`).join("; ");

const ALIASES: Record<string, keyof Item> = {
  id: "id",
  what: "what",
  title: "what",
  summary: "what",
  kind: "kind",
  type: "kind",
  state: "state",
  status: "state",
  pri: "pri",
  priority: "pri",
  capability: "capability",
  area: "capability",
  initiative: "initiative",
  needs: "needs",
  after: "needs",
  owner: "owner",
  severity: "severity",
  sev: "severity",
  impact: "impact",
  tags: "tags",
  labels: "tags",
  proof: "proof",
  test: "proof",
  spec: "proof",
  disposition: "disposition",
  resolution: "disposition",
};

/** The field a column name stands for, when it stands for one. */
export const aliasOf = (column: string): string | undefined => ALIASES[column];

/**
 * The words a closed row gives for its closing (NS-428): its state cell without the date, and its disposition cell.
 * "closed: duplicate of NS-12" → "closed: duplicate of NS-12"; an edit of the reason is an edit of this text. Empty for
 * a row that is not closed.
 */
export function closingText(cells: Record<string, string>, state: string): string {
  if (state !== "closed") return "";
  const part = (field: string) =>
    Object.entries(cells)
      .filter(([name]) => ALIASES[name] === field && cells[name])
      .map(([, v]) => v.replace(/\(\d{4}-\d{2}-\d{2}\)/g, "").replace(/\s+/g, " ").replace(/ ([:;,])/g, "$1").trim())
      .join(" ");
  return [part("state"), part("disposition")].filter(Boolean).join(" | ");
}

/** NS-515: the words in a not-closed row's state cell, dates left out, so a reason given with a priority change shows in history as a change. */
export function narrativeOf(cells: Record<string, string>, state: string): string {
  if (state === "closed") return "";
  const words = Object.entries(cells)
    .filter(([name]) => ALIASES[name] === "state" && cells[name])
    .map(([, v]) => v.replace(/\(\d{4}-\d{2}-\d{2}\)/g, "").replace(/\s+/g, " ").replace(/ ([:;,])/g, "$1").trim())
    .join(" ");
  // NS-528: the bare state word is the state, not a reason.
  return words.toLowerCase() === state.toLowerCase() ? "" : words;
}

/** Column names the register understands (any alias). */
export const KNOWN_COLUMNS = Object.keys(ALIASES);

function splitRow(line: string): string[] {
  // Split on unescaped pipes; drop the outer empties.
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return cells.map((c) => c.trim().replace(/\\\|/g, "|"));
}

const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}/.test(line) && /^[\s|:-]+$/.test(line);

/** Bronze: parse; do not reinterpret. */
// Other shapes a register may take (NS-218), read in place like tables and written back the same way.
const CHECK = /^\s*[-*]\s+\[([ xX])\]\s+([A-Z][A-Z0-9]*-\d+)\b[:.\s—–-]*(.*)$/;
const ISSUE_HEADING = /^(#{2,6})\s+([A-Z][A-Z0-9]*-\d+)\b[:.\s—–-]*(.*)$/;
const FIELD = /^\s*(?:[-*]\s+)?(?:\*\*)?([A-Za-z][A-Za-z _-]{0,24}?)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*?)\s*$/;

/** Words in a checklist title that would read as metadata, and the escape that keeps them words (NS-424). */
const META_ESCAPE = /(^|\s)\\(?=\(?P[0-3]\)?(?:\s|$)|@[\w.-]+)/g;
export const escapeMeta = (text: string) => text.replace(/(^|\s)(\(?P[0-3]\)?(?=\s|$)|@[\w.-]+)/g, "$1\\$2");

/** `- [ ] KS-1 what #tag P1 @dana`: the box is the state; a P-token is the priority; an @name the owner. */
function checklistRow(line: string, n: number, source: string, section: string): RegisterRow | undefined {
  const m = CHECK.exec(line);
  if (!m) return undefined;
  let rest = m[3]!;
  const pri = /(?:^|\s)\(?(P[0-3])\)?(?=\s|$)/.exec(rest)?.[1];
  const owner = /(?:^|\s)@([\w.-]+)/.exec(rest)?.[1];
  rest = rest.replace(/(?:^|\s)\(?P[0-3]\)?(?=\s|$)/, "").replace(/(?:^|\s)@[\w.-]+/, "").trim();
  // A backslash before a P-token or @name keeps it as words (`\@scope/pkg`, `\P0`): the writer escapes them, and old lines have none.
  rest = rest.replace(META_ESCAPE, "$1");
  const cells: Record<string, string> = { id: m[2]!, what: rest, state: m[1] === " " ? "open" : "closed" };
  if (pri) cells.pri = pri;
  if (owner) cells.owner = owner;
  return { source, line: n, section, cells, shape: "checklist" };
}

/** A file of `---` front matter with an id: one item per file (`issues/KS-1.md`). */
function frontMatterRow(text: string, source: string): RegisterRow | undefined {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return undefined;
  const close = lines.findIndex((l, k) => k > 0 && l.trim() === "---");
  if (close < 0) return undefined;
  const cells: Record<string, string> = {};
  const fields: Record<string, number> = {};
  for (let k = 1; k < close; k++) {
    const m = /^([A-Za-z][\w-]*)\s*:\s*(.*?)\s*$/.exec(lines[k]!);
    if (!m) continue;
    cells[m[1]!.toLowerCase()] = m[2]!.replace(/^["']|["']$/g, "");
    fields[m[1]!.toLowerCase()] = k + 1;
  }
  if (!cells.id) return undefined;
  if (!cells.what && !cells.title) {
    const title = lines.slice(close + 1).find((l) => /^#\s+/.test(l));
    if (title) cells.title = title.replace(/^#\s+/, "").trim();
  }
  return { source, line: 1, section: "", cells, shape: "frontmatter", fields, end: close };
}

/** Every row a register file holds: tables, checklists, a heading per issue, or one item in front matter. */
export function parseRegister(text: string, source: string): RegisterRow[] {
  const front = frontMatterRow(text, source);
  if (front) return [front];
  const rows = parseTables(text, source);
  const lines = text.split(/\r?\n/);
  let section = "";
  let open: RegisterRow | undefined;
  let level = 0;
  const close = () => {
    // A heading is an item only when it carries a state: "### KS-1 notes" alone is prose.
    if (open && (open.cells.status !== undefined || open.cells.state !== undefined)) rows.push(open);
    open = undefined;
  };
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    inTable = line.trim().startsWith("|");
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      if (open && heading[1]!.length <= level) close();
      const issue = ISSUE_HEADING.exec(line);
      if (issue && !open) {
        level = issue[1]!.length;
        open = { source, line: i + 1, section, cells: { id: issue[2]!, what: issue[3]!.trim() }, shape: "heading", fields: {}, end: i + 1 };
        continue;
      }
      if (!open) section = heading[2]!.trim();
      continue;
    }
    if (open) {
      const f = FIELD.exec(line);
      if (f && !inTable) {
        const name = f[1]!.trim().toLowerCase();
        if (open.cells[name] === undefined || name === "what") {
          open.cells[name] = f[2]!;
          open.fields![name] = i + 1;
          open.end = i + 1;
        }
      }
      continue;
    }
    if (!inTable) {
      const row = checklistRow(line, i + 1, source, section);
      if (row) rows.push(row);
    }
  }
  close();
  return rows.sort((a, b) => a.line - b.line);
}

function parseTables(text: string, source: string): RegisterRow[] {
  const lines = text.split(/\r?\n/);
  const rows: RegisterRow[] = [];
  let section = "";
  let header: string[] | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      section = heading[1]!.trim();
      header = null;
      continue;
    }
    if (!line.trim().startsWith("|")) {
      header = null;
      continue;
    }
    if (!header) {
      const cells = splitRow(line).map((c) => c.toLowerCase());
      if (cells.includes("id") && isDivider(lines[i + 1] ?? "")) {
        header = cells;
        i++; // skip divider
      }
      continue;
    }
    const cells = splitRow(line);
    const record: Record<string, string> = {};
    header.forEach((name, n) => (record[name] = cells[n] ?? ""));
    if (cells.length !== header.length) record.__width = String(cells.length);
    rows.push({ source, line: i + 1, section, cells: record });
  }
  return rows;
}

/** Silver: one derivation per fact; structural faults reported, not repaired. */
export function normalize(rows: RegisterRow[], config: RegisterConfig = {}): RegisterFacts {
  const words = stateWords(config);
  const kinds = config.kinds ?? DEFAULT_KINDS;
  const faults: string[] = [];
  const seen = new Map<string, Item>();
  const items: Item[] = [];
  // Unknown states, one finding per state (R2 provider): the first sighting holds the place, the rest are counted.
  const unknown = new Map<string, { at: number; ids: string[]; where: string; near?: string }>();
  for (const row of rows) {
    const where = row.at ?? `${row.source}:${row.line}`;
    const item: Item = {
      id: "",
      what: "",
      kind: "",
      state: "",
      pri: "",
      needs: [],
      tags: [],
      section: row.section,
      source: row.source,
      line: row.line,
    };
    for (const [name, value] of Object.entries(row.cells)) {
      const field = ALIASES[name];
      if (field === "needs") item.needs = value.split(/[\s,]+/).filter(Boolean);
      else if (field === "tags") (item.tags ??= []).push(...value.split(/[\s,]+/).map((t) => t.replace(/^#/, "").toLowerCase()).filter(Boolean));
      else if (field && value) (item as unknown as Record<string, unknown>)[field] = value;
    }
    // A state may carry a date, as in "open (2026-11-30)".
    item.tags = [...new Set([...hashtags(item.what), ...(item.tags ?? [])])];
    const rawState = item.state;
    const dated = /\((\d{4}-\d{2}-\d{2})\)/.exec(rawState);
    if (dated) item.since = dated[1];
    const word = rawState.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();
    const read = leadingState(rawState, words);
    const state = read?.state ?? stateOf(word, words);
    item.state = state ?? word;
    if (state && (read?.said ?? word) !== state) item.said = read?.said ?? word;
    if (item.state === "closed") {
      const lead = read?.said ?? word;
      const after = read ? rawState.trim().toLowerCase().replace(/^[*_]+/, "").slice(lead.length).replace(/^[*_]*\s*(\(\d{4}-\d{2}-\d{2}\))?\s*[:·—–]?\s*/, "") : "";
      const d = (item.disposition && dispositionWord(item.disposition)) || (item.said && dispositionWord(item.said)) || dispositionOfReason(after)?.disposition;
      if (d) item.disposition = d;
      else delete item.disposition;
    } else delete item.disposition;
    item.kind = (item.kind || "defect").toLowerCase();
    if (row.cells.__width) faults.push(`${where}: row has ${row.cells.__width} cells, header has fewer or more`);
    if (!item.id) {
      faults.push(`${where}: row has no id`);
      continue;
    }
    const prior = seen.get(item.id);
    if (prior) faults.push(`${where}: duplicate id ${item.id} (first at ${prior.source}:${prior.line})`);
    if (item.state && !stateOf(item.state, words)) {
      // A typo of a known word, or a word of the repository's own that nobody has said the meaning of yet.
      const seenState = unknown.get(item.state);
      if (seenState) seenState.ids.push(item.id);
      else {
        const near = Object.values(words).flat().find((w) => w.length > 3 && within(item.state, w, 2));
        unknown.set(item.state, { at: faults.length, ids: [item.id], where, near });
        faults.push("");
      }
    }
    if (!kinds.includes(item.kind)) faults.push(`${where}: ${item.id} has unknown kind "${item.kind}"`);
    const fixed = inOrder(item);
    seen.set(fixed.id, fixed);
    items.push(fixed);
  }
  for (const [state, u] of unknown) {
    const fix = u.near ? `did you mean "${u.near}"?` : `say which state it means in .haystack: [register] states = { closed = ["${state}"] }, or open, active, held`;
    faults[u.at] =
      u.ids.length === 1
        ? `${u.where}: ${u.ids[0]} has unknown state "${state}" (${fix})`
        : `${u.where}: ${u.ids.length} items have unknown state "${state}", e.g. ${u.ids.slice(0, 3).join(", ")} (${fix})`;
  }
  // Long-horizon structure: references must resolve and dependencies must not loop.
  for (const item of items) {
    const where = `${item.source}:${item.line}`;
    for (const need of item.needs) if (!seen.has(need)) faults.push(`${where}: ${item.id} needs unknown ${need}`);
    if (item.initiative && seen.get(item.initiative)?.kind !== "initiative")
      faults.push(`${where}: ${item.id} belongs to ${item.initiative}, which is not an initiative`);
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string, path: string[]): void => {
    if (done.has(id)) return;
    if (visiting.has(id)) {
      faults.push(`dependency cycle: ${[...path.slice(path.indexOf(id)), id].join(" → ")}`);
      return;
    }
    visiting.add(id);
    for (const need of seen.get(id)?.needs ?? []) visit(need, [...path, id]);
    visiting.delete(id);
    done.add(id);
  };
  for (const item of items) visit(item.id, []);
  return { items, faults, partial: [], unread: [] };
}

/** Items providers gave in this command, by provider name (facts.ts); undefined for one that gave none. */
export type Provided = Record<
  string,
  { id: string; what: string; state: string; kind?: string; pri?: string; capability?: string; file?: string; line?: number; date?: string; section?: string; owner?: string; needs?: string[] }[] | undefined
>;

/**
 * The register's facts. With `provided` (the command's snapshot, facts.ts) a provider: source reads those items;
 * without it, the provider's last saved result.
 */
export async function readRegister(root: string, config: RegisterConfig = {}, provided?: Provided): Promise<RegisterFacts> {
  // One read per request (NS-609): the rows are read and parsed once, and each asker gets its own lists over the same items.
  if (provided) return readRegisterNow(root, config, provided);
  const f = await snap(root, `register\0${JSON.stringify(config)}`, () => readRegisterNow(root, config));
  return { ...f, items: [...f.items], faults: [...f.faults], partial: [...f.partial], unread: [...f.unread] };
}

const notRead = new Map<string, string>();
/** Providers that a read of this command found no items from, each with why (NS-797): what was answered leaves them out. */
export const unreadProviders = (): string[] => [...notRead.values()];
/** A read found nothing from this provider, and why; or it found something (no `why`). The feature map's read says so too (NS-827). */
export const providerRead = (name: string, why?: string): void => void (why === undefined ? notRead.delete(`provider:${name}`) : notRead.set(`provider:${name}`, `provider:${name}: ${why}`));

const lostSources = new Map<string, string>();
/** Register files that a read of this command found gone or unreadable, each with what brings it back: what was answered leaves them out. */
export const unreadSources = (): string[] => [...lostSources.values()];

async function readRegisterNow(root: string, config: RegisterConfig = {}, provided?: Provided): Promise<RegisterFacts> {
  counted("register");
  const rows: RegisterRow[] = [];
  const unread: string[] = [];
  const partial: PartialSource[] = [];
  const silent: RegisterFacts["unread"] = [];
  for (const source of expandSources(root, config.sources)) {
    if (source.startsWith("provider:")) {
      const got = await providerRows(root, source, provided);
      if (!got) {
        const why = provided ? "" : await unavailable(root, source);
        if (!provided) notRead.set(source, `${source}: ${why}`);
        silent.push({ source, why: `gave no items${why ? `: ${why}` : ""}`, restore: "hs verify runs the provider" });
        unread.push(provided ? `${source}: the provider gave no items` : `${source}: ${why}; hs verify runs the provider`);
      } else notRead.delete(source);
      rows.push(...(got ?? []));
      continue;
    }
    const file = Bun.file(`${root}/${source}`);
    if (!(await file.exists())) {
      // Never committed: a new register, holding nothing (lint says so); the first `hs register add` writes it.
      // Committed once and gone: partial data, so no absence over it is known (NS-390 lostAt, NS-421).
      const { lostAt } = await import("./lost.ts");
      const lost = lostAt(root, source);
      if (lost) partial.push({ source, why: "missing", restore: `git checkout ${lost} -- ${source}` });
      continue;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      partial.push({ source, why: "unreadable", restore: `make ${source} readable again` });
      continue;
    }
    const found = parseRegister(text, source);
    // A file that holds no register at all is said, not read as an empty one (NS-760); a table with no rows is empty.
    if (!found.length && !tables(text).length) unread.push(noRegister(source));
    rows.push(...found);
  }
  const facts = normalize(rows, config);
  facts.faults.push(...unread);
  facts.partial = partial;
  facts.unread = [...partial.map((p) => ({ ...p, why: `is ${p.why}` })), ...silent];
  for (const p of partial) lostSources.set(p.source, `${p.source} is ${p.why}: ${p.restore}`);
  return facts;
}

/** The fault for a register file with nothing a register is read from; hsr says the same words (crates/hsr/src/register.rs). */
const noRegister = (source: string) => `${source}: no table with an id column, and no checklist, heading or front matter item`;

/** Why a read has no items from a provider (NS-698): it never ran, its last run was at fault, or what was accepted cannot be read. */
async function unavailable(root: string, source: string): Promise<string> {
  const { selectProviders } = await import("./providers.ts");
  const s = selectProviders(root, [source.slice("provider:".length)])[0]!;
  return s.fault ?? "it gave no items list";
}

export interface Selection {
  state?: string;
  kind?: string;
  pri?: string;
  capability?: string;
}

export function select(items: Item[], s: Selection): Item[] {
  return items.filter(
    (i) =>
      (!s.state || i.state === s.state) &&
      (!s.kind || i.kind === s.kind) &&
      (!s.pri || i.pri.toLowerCase() === s.pri.toLowerCase()) &&
      (!s.capability || i.capability === s.capability),
  );
}

export function itemLine(i: Item): string {
  return [i.id.padEnd(8), i.pri.padEnd(3), i.kind.padEnd(11), (i.said ?? i.state).padEnd(7), (i.capability ?? "").padEnd(14), i.what]
    .join(" ")
    .trimEnd();
}

// ---- Mutations: return a patch; apply only when asked. ----

function escapeCell(value: string): string {
  return value.replaceAll("|", "\\|");
}

/** The `\r` of a Windows line ending: a line that is rewritten keeps it. */
const endOf = (line: string) => (line.endsWith("\r") ? "\r" : "");

/** Puts a new line at `at`, ending as the file's lines do. */
function insertLine(lines: string[], at: number, line: string): void {
  if (at < lines.length) lines.splice(at, 0, line + endOf(lines[at - 1] ?? lines[at]!));
  else {
    // The last line has no newline of its own yet: it gets the file's.
    if (lines.some(endOf)) lines[at - 1] += "\r";
    lines.push(line);
  }
}

interface Table {
  section: string;
  header: string[];
  /** 0-based index of the header line. */
  start: number;
  /** 0-based index one past the table's last line. */
  end: number;
}

/** Register tables by their header, so an empty table is still a table. */
export function tables(text: string): Table[] {
  const lines = text.split(/\r?\n/);
  const out: Table[] = [];
  let section = "";
  for (let i = 0; i < lines.length; i++) {
    const heading = /^#{1,6}\s+(.*)$/.exec(lines[i]!);
    if (heading) section = heading[1]!.trim();
    if (!lines[i]!.trim().startsWith("|") || !isDivider(lines[i + 1] ?? "")) continue;
    const header = splitRow(lines[i]!).map((c) => c.toLowerCase());
    let end = i + 2;
    while (end < lines.length && lines[end]!.trim().startsWith("|")) end++;
    if (header.includes("id")) out.push({ section, header, start: i, end });
    i = end - 1;
  }
  return out;
}

/** A source may be a glob (`issues/*.md`, one item per file): the files it names today, sorted (NS-218). */
export function expandSources(root: string, sources: string[] = []): string[] {
  return sources.flatMap((s) => (/[*?[{]/.test(s) ? [...new Glob(s).scanSync({ cwd: root, dot: false })].sort() : [s]));
}

/** The table a `--section` names: the exact section wins; else one substring match; several are refused by name (NS-424). */
function pickTable(all: Table[], section?: string): Table | undefined {
  if (!section) return all.at(-1);
  const want = section.trim().toLowerCase();
  const exact = all.filter((t) => t.section.toLowerCase() === want);
  if (exact.length) return exact.at(-1);
  const some = all.filter((t) => t.section.toLowerCase().includes(want));
  const names = [...new Set(some.map((t) => t.section))];
  if (names.length > 1) throw new Error(`--section "${section}" matches ${names.map((n) => `"${n}"`).join(", ")}; name one exactly`);
  return some.at(-1);
}

/** Appends an item in the file's own shape: a table row, a checklist line, or a heading with its fields. */
export function insertRow(text: string, source: string, values: Record<string, string>, section?: string): string {
  if (!tables(text).length) {
    const rows = parseRegister(text, source);
    const last = rows.at(-1);
    if (last?.shape === "checklist") {
      const line = `- [ ] ${values.id} ${escapeMeta(values.what!)}${values.pri ? ` ${values.pri}` : ""}${values.owner ? ` @${values.owner}` : ""}`;
      const lines = text.split("\n");
      insertLine(lines, last.line, line);
      return lines.join("\n");
    }
    if (last?.shape === "heading") {
      const lines = text.split("\n");
      const hashes = /^(#+)/.exec(lines[last.line - 1]!)![1]!;
      const sample = lines[Object.values(last.fields ?? {})[0]! - 1] ?? "";
      const bullet = /^\s*[-*]\s/.test(sample) ? "- " : "";
      const bold = /\*\*/.test(sample);
      const field = (k: string, v: string) => `${bullet}${bold ? `**${k}:**` : `${k}:`} ${v}`;
      const extra = [["Kind", values.kind], ["Priority", values.pri], ["Capability", values.capability], ["Owner", values.owner]].filter(([, v]) => v).map(([k, v]) => field(k!, v!));
      const nl = text.includes("\r\n") ? "\r\n" : "\n";
      return `${text.trimEnd()}${nl}${nl}${[`${hashes} ${values.id} ${values.what}`, field("Status", values.state ?? "open"), ...extra].join(nl)}${nl}`;
    }
  }
  const target = pickTable(tables(text), section);
  if (!target) throw new Error(section ? `no register table in section "${section}" of ${source}` : `no register table in ${source}`);
  const row = `| ${target.header.map((h) => escapeCell(values[ALIASES[h] ?? h] ?? values[h] ?? "")).join(" | ")} |`;
  const lines = text.split("\n");
  insertLine(lines, target.end, row);
  return lines.join("\n");
}

/** Rewrites one cell of an existing row, located by its bronze source line. */
export function setCell(text: string, item: Item, field: keyof Item, value: string): string {
  const lines = text.split("\n");
  const rows = parseRegister(text, item.source);
  const row = rows.find((r) => r.line === item.line);
  if (!row) throw new Error(`cannot locate ${item.id} at ${item.source}:${item.line}`);
  if (row.shape === "checklist") return setChecklist(lines, row, item, field, value);
  if (row.shape === "heading" || row.shape === "frontmatter") return setField(lines, row, field, value);
  const header = Object.keys(row.cells).filter((k) => k !== "__width");
  const column = header.findIndex((h) => ALIASES[h] === field);
  if (column < 0) throw new Error(`${item.source} has no ${String(field)} column`);
  const cells = splitRow(lines[item.line - 1]!);
  cells[column] = value;
  lines[item.line - 1] = `| ${cells.map(escapeCell).join(" | ")} |${endOf(lines[item.line - 1]!)}`;
  return lines.join("\n");
}

/** A checklist line keeps its shape: the box for the state, a P-token for the priority, an @name for the owner. */
function setChecklist(lines: string[], row: RegisterRow, item: Item, field: keyof Item, value: string): string {
  const k = row.line - 1;
  // A Windows line ending stays at the end, whatever is appended to the line.
  const end = lines[k]!.endsWith("\r") ? "\r" : "";
  let line = lines[k]!.slice(0, lines[k]!.length - end.length);
  if (field === "state") {
    const word = value.replace(/\s*\(.*$/, "").replace(/:.*$/, "").trim().toLowerCase();
    const state = stateOf(word, STATE_WORDS);
    if (state !== "open" && state !== "closed") throw new Error(`${item.id} is a checklist line: it can be open or closed, not ${value}`);
    line = line.replace(/\[[ xX]\]/, state === "closed" ? "[x]" : "[ ]");
  } else if (field === "pri") {
    line = /(\s)\(?P[0-3]\)?(?=\s|$)/.test(line) ? line.replace(/(\s)\(?P[0-3]\)?(?=\s|$)/, `$1${value}`) : `${line} ${value}`;
  } else if (field === "owner") {
    line = /\s@[\w.-]+/.test(line) ? line.replace(/(\s)@[\w.-]+/, `$1@${value}`) : `${line} @${value}`;
  } else throw new Error(`${item.id} is a checklist line: it has no ${String(field)}; write it in the line's text`);
  lines[k] = line + end;
  return lines.join("\n");
}

/** A heading's or front matter's field line, rewritten in place; a missing field is added in the same style. */
function setField(lines: string[], row: RegisterRow, field: keyof Item, value: string): string {
  const name = Object.keys(row.fields ?? {}).find((h) => (ALIASES[h] ?? h) === field);
  if (name) {
    const k = row.fields![name]! - 1;
    if (row.shape === "frontmatter") lines[k] = lines[k]!.replace(/:.*/, `: ${value}`);
    else {
      const f = FIELD.exec(lines[k]!)!;
      const at = lines[k]!.lastIndexOf(f[2]!);
      lines[k] = f[2] ? `${lines[k]!.slice(0, at)}${value}${lines[k]!.slice(at + f[2]!.length)}` : `${lines[k]!.trimEnd()} ${value}${endOf(lines[k]!)}`;
    }
    return lines.join("\n");
  }
  const label = field === "state" ? "status" : field === "pri" ? "priority" : String(field);
  if (row.shape === "frontmatter") insertLine(lines, row.end!, `${label}: ${value}`);
  else {
    // The style of the fields already there: "- Status: open" or "Status: open".
    const sample = Object.values(row.fields ?? {})[0];
    const bullet = sample && /^\s*[-*]\s/.test(lines[sample - 1]!) ? "- " : "";
    const bold = sample && /\*\*/.test(lines[sample - 1]!);
    const cap = label[0]!.toUpperCase() + label.slice(1);
    insertLine(lines, row.end!, `${bullet}${bold ? `**${cap}:**` : `${cap}:`} ${value}`);
  }
  return lines.join("\n");
}

function rawCell(text: string, item: Item, field: keyof Item): string {
  const row = parseRegister(text, item.source).find((r) => r.line === item.line);
  const key = Object.keys(row?.cells ?? {}).find((h) => ALIASES[h] === field);
  return key ? (row!.cells[key] ?? "") : "";
}

export interface FilePatch {
  path: string;
  next: string;
  description: string;
}

/** Plans adding an item. Refuses duplicate ids. Nothing is written here. */
/**
 * The next free id: the most common prefix among the register's items (initiatives aside), one past its highest
 * number. AB-3, AB-12, AB-7 → AB-13. An empty register starts at ITEM-1.
 */
export function nextId(items: Pick<Item, "id" | "kind">[]): string {
  const prefix = mainPrefix(items);
  return prefix ? `${prefix}-${highestOf(items.filter((i) => i.kind !== "initiative"), prefix) + 1}` : "ITEM-1";
}

/** The most common id prefix among the items (initiatives aside), or undefined for an empty register. */
export function mainPrefix(items: Pick<Item, "id" | "kind">[]): string | undefined {
  const counts = new Map<string, number>();
  for (const i of items) {
    const m = i.kind === "initiative" ? undefined : /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(i.id);
    if (m) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const highestOf = (items: Pick<Item, "id">[], prefix: string) =>
  Math.max(0, ...items.map((i) => (i.id.startsWith(`${prefix}-`) && /^\d+$/.test(i.id.slice(prefix.length + 1)) ? Number(i.id.slice(prefix.length + 1)) : 0)));

/** The next id from a lane's lease (NS-438): one past the highest used in the first range with room. */
export function nextLeasedId(items: Pick<Item, "id">[], leases: { lane: string; prefix: string; from: number; to: number }[]): string {
  for (const l of leases) {
    const used = highestOf(items.filter((i) => i.id.startsWith(`${l.prefix}-`) && Number(i.id.slice(l.prefix.length + 1)) >= l.from && Number(i.id.slice(l.prefix.length + 1)) <= l.to), l.prefix);
    const n = used ? used + 1 : l.from;
    if (n <= l.to) return `${l.prefix}-${n}`;
  }
  const l = leases.at(-1)!;
  throw new Error(`lane ${l.lane}'s lease ${l.prefix}-${l.from}..${l.prefix}-${l.to} is used up: lease more with hs lane ids --lane ${l.lane} --apply`);
}

export async function planAdd(
  root: string,
  config: RegisterConfig = {},
  values: { id: string; what: string; kind?: string; pri?: string; capability?: string; section?: string; source?: string; initiative?: string; needs?: string; owner?: string; lease?: { lane: string; prefix: string; from: number; to: number }[] },
): Promise<FilePatch> {
  const facts = await readRegister(root, config);
  if (!values.id && values.what && facts.unread.length) throw new Error(`the next free id is not known: ${unreadWords(facts)}`);
  // No id given: the next free one, in the register's usual prefix (NS-177).
  if (!values.id && values.what) values = { ...values, id: values.lease?.length ? nextLeasedId(facts.items, values.lease) : nextId(facts.items) };
  if (!values.id || !values.what) throw new Error("id and what are required");
  if (lookFor(facts, values.id)) throw new Error(`${values.id} already exists`);
  if (values.pri && !/^P[0-3]$/.test(values.pri)) throw new Error(`priority ${values.pri} is not P0–P3`);
  const kind = values.kind ?? "defect";
  const kinds = config.kinds ?? DEFAULT_KINDS;
  if (!kinds.includes(kind)) throw new Error(`unknown kind ${kind} (expected ${kinds.join(", ")})`);
  const source = values.source ?? config.homes?.[kind] ?? config.sources?.find((s) => !s.startsWith("provider:"));
  if (!source) throw new Error("no register source configured in .haystack [register]");
  for (const ref of [values.initiative, ...(values.needs ?? "").split(/[\s,]+/)].filter(Boolean))
    if (!lookFor(facts, ref!)) throw new Error(`${values.id} refers to unknown ${ref}`);
  if (/[*?[{]/.test(source)) {
    // One item per file: a new file beside the others, in their front matter style (NS-218).
    const dir = source.slice(0, source.search(/[*?[{]/)).replace(/\/[^/]*$/, "");
    const path = `${dir ? `${dir}/` : ""}${values.id}.md`;
    const front = [["id", values.id], ["title", values.what], ["kind", kind], ["status", "open"], ["priority", values.pri ?? "P2"], ["capability", values.capability], ["initiative", values.initiative], ["needs", (values.needs ?? "").split(/[\s,]+/).filter(Boolean).join(" ")], ["owner", values.owner]]
      .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
    return { path, next: `---\n${front.join("\n")}\n---\n\n# ${values.what}\n`, description: `add ${values.id} as ${path}` };
  }
  const file = Bun.file(`${root}/${source}`);
  // The first item starts the register: a heading and a table with the columns Haystack reads.
  const text = (await file.exists())
    ? await file.text()
    : "# Register\n\nOne table per area, or one for everything. States: open, active, held, closed, or your own words named in .haystack ([register] states).\n\n| id | what | kind | state | pri | capability | owner |\n|---|---|---|---|---|---|---|\n";
  const row = {
    id: values.id, what: values.what, kind, state: "open", pri: values.pri ?? "P2", capability: values.capability ?? "",
    initiative: values.initiative ?? "", needs: (values.needs ?? "").split(/[\s,]+/).filter(Boolean).join(" "), owner: values.owner ?? "",
  };
  return { path: source, next: insertRow(text, source, row, values.section), description: `add ${values.id} to ${source}` };
}

/** Plans changing an item's state. */
/**
 * A provider's items, kept where they live (NS-215): rows from its last saved result, or undefined before it has run.
 * Reading runs nothing; they are written only through an adapter.
 */
export async function providerRows(root: string, source: string, provided?: Provided): Promise<RegisterRow[] | undefined> {
  const name = source.slice("provider:".length);
  if (!provided && root) await (await import("./providers.ts")).freshenProvided(root);
  const items = provided ? provided[name] : (await import("./providers.ts")).providedItems(root, name);
  // A date rides in the state cell as a Markdown register writes it ("open (2026-11-20)"), so age reads one way.
  return items?.map((i, k) => ({
    source,
    line: k + 1,
    ...(i.file ? { at: i.line ? `${i.file}:${i.line}` : i.file } : {}),
    section: i.section ?? i.file ?? "",
    cells: {
      id: i.id,
      what: i.what,
      state: i.date ? `${i.state} (${i.date})` : i.state,
      kind: i.kind ?? "requirement",
      pri: i.pri ?? "",
      capability: i.capability ?? "",
      ...(i.owner ? { owner: i.owner } : {}),
      ...(i.needs?.length ? { needs: i.needs.join(" ") } : {}),
    },
  }));
}

/** An item a provider keeps is changed only through the repository's adapter. */
const kept = (item: Item) => {
  if (item.source.startsWith("provider:"))
    throw new Error(`${item.id} is kept by ${item.source} where it lives; name an adapter ([register] adapter) to change it`);
};

/** The item to change; throws when there is none, or it is kept elsewhere. */
async function writable(root: string, config: RegisterConfig, id: string): Promise<Item> {
  const item = lookFor(await readRegister(root, config), id);
  if (!item) throw new Error(`no item ${id}`);
  kept(item);
  return item;
}

export async function planSetState(root: string, config: RegisterConfig = {}, id: string, state: string, written?: string, reason?: string): Promise<FilePatch> {
  const item = await writable(root, config, id);
  const words = stateWords(config);
  const meant = stateOf(state, words);
  if (!meant) throw new Error(`unknown state ${state} (expected ${Object.keys(words).join(", ")}, or a word for one in [register] states)`);
  checkClosure(id, state, reason, words);
  // Written in the repository's words: "closed" becomes its first word for closed ("fixed"), and a cell that carried
  // a date ("open (2026-11-02)") carries today's.
  const text = written ?? (await Bun.file(`${root}/${item.source}`).text());
  const before = rawCell(text, item, "state");
  const word = state.toLowerCase() === meant && !(Array.isArray(config.states) || !config.states) ? words[meant]![0]! : state;
  const today = dayOf();
  // A narrative cell ("open (2026-12-03): acceptance: …") keeps its evidence: only the leading word changes, and its
  // date, if it has one, becomes today's.
  const lead = leadingState(before, words);
  const narrative = lead && before.trim().toLowerCase().replace(/^[*_]+/, "").replace(/[*_]+$/, "") !== lead.said
    ? new RegExp(`^(\\s*[*_]*)(${lead.said.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})([*_]*\\s*)(\\(\\d{4}-\\d{2}-\\d{2}\\))?`, "i").exec(before)
    : null;
  const dated = narrative
    ? `${narrative[1]}${word}${narrative[3]}${narrative[4] ? `(${today})` : ""}${before.slice(narrative[0].length)}`.trim()
    : /\(\d{4}-\d{2}-\d{2}\)\s*$/.test(before) ? `${word} (${today})` : word;
  // A reason (NS-190) is the cell's narrative, dated: "closed (2026-12-07): duplicate of NS-12". It replaces any
  // earlier narrative, since it says why the state is what it now is.
  const why = reason?.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  const cell = why ? `${word} (${today}): ${why}` : dated;
  return { path: item.source, next: setCell(text, item, "state", cell), description: `set ${id} state ${item.said ?? item.state} → ${word}${meant !== word ? ` (${meant})` : ""}${why ? `: ${why}` : ""}` };
}

/**
 * NS-515: a reason that accompanies a change that is not a state change (priority, capability, owner, what). The register
 * holds it where it holds a state's reason, the state cell's dated narrative, with the state word kept and the earlier
 * narrative after "was:" so no acceptance text is lost; `hs register history` shows the cell's change. A format with no
 * such cell says so plainly.
 */
export async function planSetReason(root: string, config: RegisterConfig = {}, id: string, reason: string, written?: string): Promise<FilePatch> {
  const item = await writable(root, config, id);
  const text = written ?? (await Bun.file(`${root}/${item.source}`).text());
  const row = parseRegister(text, item.source).find((r) => r.line === item.line);
  const hasState = Object.keys(row?.cells ?? {}).some((h) => ALIASES[h] === "state");
  if (row?.shape === "checklist" || !row || !hasState)
    throw new Error(`--reason: ${id} is ${row?.shape === "checklist" ? "a checklist line (only a box, a priority and an owner)" : `in ${item.source}, which has no state column`}, so it has nowhere to keep a reason; say why in the commit or a note, or leave --reason out`);
  const words = stateWords(config);
  const before = rawCell(text, item, "state");
  const lead = leadingState(before, words);
  const trimmed = before.trim().replace(/^[*_]+/, "");
  const word = lead ? trimmed.slice(0, lead.said.length) : item.state;
  const old = (lead ? trimmed.slice(lead.said.length) : trimmed).replace(/^[*_]*\s*(\(\d{4}-\d{2}-\d{2}\))?\s*[:·—–]?\s*/, "").trim();
  const today = dayOf();
  const why = reason.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  const cell = `${word} (${today}): ${why}${old ? `; was: ${old.replace(/\|/g, "/")}` : ""}`;
  return { path: item.source, next: setCell(text, item, "state", cell), description: `set ${id} reason: ${why}` };
}

/** The fields grooming changes besides state (NS-190): priority, capability, owner, and the item's own words. */
export const SETTABLE = ["pri", "capability", "owner", "what"] as const;

/** Plans changing one field of an item, in place, on `written` (the file as already patched) when given. */
export async function planSetField(root: string, config: RegisterConfig = {}, id: string, field: (typeof SETTABLE)[number], value: string, written?: string): Promise<FilePatch> {
  const item = await writable(root, config, id);
  if (field === "pri" && !/^P[0-3]$/.test(value)) throw new Error(`priority ${value} is not P0–P3`);
  if (field === "what") value = value.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  if (field === "what" && !value) throw new Error("--what needs some words");
  const text = written ?? (await Bun.file(`${root}/${item.source}`).text());
  const before = rawCell(text, item, field);
  return { path: item.source, next: setCell(text, item, field, value), description: `set ${id} ${field} ${before || "—"} → ${value}` };
}
