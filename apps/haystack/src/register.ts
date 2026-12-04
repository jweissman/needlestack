// The register: Markdown tables are the database, git is its history. Haystack
// parses them (bronze), normalizes them (silver) and judges them (gold) without
// ever writing a derived value back as a second source of truth.
//
// Generalized from the Kyrie haystack: any Markdown table whose header has an
// `id` column is part of the register. Column names are matched loosely so a
// repository can keep its own words (status/state, title/what, priority/pri).

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";

export const DEFAULT_STATES = ["open", "active", "held", "closed"];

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
  const candidates = Object.entries(words).flatMap(([state, list]) => [state, ...list].map((said) => ({ state, said })))
    .sort((a, b) => b.said.length - a.said.length);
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

/** Edit distance, for near misses ("opne", "stauts"). */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/** The states this register can hold: the four, plus any the older list form declared. */
export const statesOf = (config: RegisterConfig = {}) => Object.keys(stateWords(config));
export const DEFAULT_KINDS = ["initiative", "defect", "requirement", "direction", "support", "feature", "debt"];

/** Bronze: one authored row, exactly as written, with its source location. */
export interface RegisterRow {
  source: string;
  line: number;
  section: string;
  cells: Record<string, string>;
}

/** Silver: a normalized item. */
export interface Item {
  id: string;
  what: string;
  kind: string;
  /** One of the states (open, active, held, closed), read from the repository's word. */
  state: string;
  /** The repository's own word for the state, when it is not the state's name ("fixed", "wontfix"). */
  said?: string;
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

/** Hashtags in text, in order: `#parser`, `#error-messages`; never `#14` (an issue number) or a URL fragment. */
export function hashtags(text: string): string[] {
  return [...text.matchAll(/(?:^|[\s(])#([A-Za-z][\w-]*)/g)].map((m) => m[1]!.toLowerCase());
}

export interface RegisterFacts {
  items: Item[];
  faults: string[];
}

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
};

/** Column names the register understands (any alias). */
export const KNOWN_COLUMNS = Object.keys(ALIASES);

function splitRow(line: string): string[] {
  // Split on unescaped pipes; drop the outer empties.
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return cells.map((c) => c.trim().replace(/\\\|/g, "|"));
}

const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}/.test(line) && /^[\s|:-]+$/.test(line);

/** Bronze: parse; do not reinterpret. */
export function parseRegister(text: string, source: string): RegisterRow[] {
  const lines = text.split("\n");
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
  for (const row of rows) {
    const where = `${row.source}:${row.line}`;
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
      const near = Object.values(words).flat().find((w) => w.length > 3 && distance(item.state, w) <= 2);
      faults.push(`${where}: ${item.id} has unknown state "${item.state}" (${near ? `did you mean "${near}"?` : `say which state it means in .haystack: [register] states = { closed = ["${item.state}"] }, or open, active, held`})`);
    }
    if (!kinds.includes(item.kind)) faults.push(`${where}: ${item.id} has unknown kind "${item.kind}"`);
    seen.set(item.id, item);
    items.push(item);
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
  return { items, faults };
}

export async function readRegister(root: string, config: RegisterConfig = {}): Promise<RegisterFacts> {
  const rows: RegisterRow[] = [];
  for (const source of config.sources ?? []) {
    const file = Bun.file(`${root}/${source}`);
    // A source that is not there yet holds nothing (lint says so); the first `hs register add` writes it.
    if (!(await file.exists())) continue;
    rows.push(...parseRegister(await file.text(), source));
  }
  const facts = normalize(rows, config);
  return facts;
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

export interface Patch {
  path: string;
  before: string;
  after: string;
  description: string;
}

function escapeCell(value: string): string {
  return value.replaceAll("|", "\\|");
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
  const lines = text.split("\n");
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

/** Appends a row to the last table in `section` (or the last table in the file). */
export function insertRow(text: string, source: string, values: Record<string, string>, section?: string): string {
  const target = tables(text)
    .filter((t) => !section || t.section.toLowerCase().includes(section.toLowerCase()))
    .at(-1);
  if (!target) throw new Error(section ? `no register table in section "${section}" of ${source}` : `no register table in ${source}`);
  const row = `| ${target.header.map((h) => escapeCell(values[ALIASES[h] ?? h] ?? values[h] ?? "")).join(" | ")} |`;
  const lines = text.split("\n");
  lines.splice(target.end, 0, row);
  return lines.join("\n");
}

/** Rewrites one cell of an existing row, located by its bronze source line. */
export function setCell(text: string, item: Item, field: keyof Item, value: string): string {
  const lines = text.split("\n");
  const rows = parseRegister(text, item.source);
  const row = rows.find((r) => r.line === item.line);
  if (!row) throw new Error(`cannot locate ${item.id} at ${item.source}:${item.line}`);
  const header = Object.keys(row.cells).filter((k) => k !== "__width");
  const column = header.findIndex((h) => ALIASES[h] === field);
  if (column < 0) throw new Error(`${item.source} has no ${String(field)} column`);
  const cells = splitRow(lines[item.line - 1]!);
  cells[column] = value;
  lines[item.line - 1] = `| ${cells.map(escapeCell).join(" | ")} |`;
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
  const counts = new Map<string, number>();
  const highest = new Map<string, number>();
  for (const i of items) {
    if (i.kind === "initiative") continue;
    const m = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(i.id);
    if (!m) continue;
    counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
    highest.set(m[1]!, Math.max(highest.get(m[1]!) ?? 0, Number(m[2])));
  }
  const prefix = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return prefix ? `${prefix}-${highest.get(prefix)! + 1}` : "ITEM-1";
}

export async function planAdd(
  root: string,
  config: RegisterConfig = {},
  values: { id: string; what: string; kind?: string; pri?: string; capability?: string; section?: string; source?: string; initiative?: string; needs?: string; owner?: string },
): Promise<FilePatch> {
  const facts = await readRegister(root, config);
  // No id given: the next free one, in the register's usual prefix (NS-177).
  if (!values.id && values.what) values = { ...values, id: nextId(facts.items) };
  if (!values.id || !values.what) throw new Error("id and what are required");
  if (facts.items.some((i) => i.id === values.id)) throw new Error(`${values.id} already exists`);
  const kind = values.kind ?? "defect";
  const kinds = config.kinds ?? DEFAULT_KINDS;
  if (!kinds.includes(kind)) throw new Error(`unknown kind ${kind} (expected ${kinds.join(", ")})`);
  const source = values.source ?? config.sources?.[0];
  if (!source) throw new Error("no register source configured in .haystack [register]");
  const file = Bun.file(`${root}/${source}`);
  // The first item starts the register: a heading and a table with the columns Haystack reads.
  const text = (await file.exists())
    ? await file.text()
    : "# Register\n\nOne table per area, or one for everything. States: open, active, held, closed, or your own words named in .haystack ([register] states).\n\n| id | what | kind | state | pri | capability | owner |\n|---|---|---|---|---|---|---|\n";
  for (const ref of [values.initiative, ...(values.needs ?? "").split(/[\s,]+/)].filter(Boolean))
    if (!facts.items.some((i) => i.id === ref)) throw new Error(`${values.id} refers to unknown ${ref}`);
  const row = {
    id: values.id, what: values.what, kind, state: "open", pri: values.pri ?? "P2", capability: values.capability ?? "",
    initiative: values.initiative ?? "", needs: (values.needs ?? "").split(/[\s,]+/).filter(Boolean).join(" "), owner: values.owner ?? "",
  };
  return { path: source, next: insertRow(text, source, row, values.section), description: `add ${values.id} to ${source}` };
}

/** Plans changing an item's state. */
export async function planSetState(root: string, config: RegisterConfig = {}, id: string, state: string, written?: string): Promise<FilePatch> {
  const facts = await readRegister(root, config);
  const item = facts.items.find((i) => i.id === id);
  if (!item) throw new Error(`no item ${id}`);
  const words = stateWords(config);
  const meant = stateOf(state, words);
  if (!meant) throw new Error(`unknown state ${state} (expected ${Object.keys(words).join(", ")}, or a word for one in [register] states)`);
  // Written in the repository's words: "closed" becomes its first word for closed ("fixed"), and a cell that carried
  // a date ("open (2026-11-02)") carries today's.
  const text = written ?? (await Bun.file(`${root}/${item.source}`).text());
  const before = rawCell(text, item, "state");
  const word = state.toLowerCase() === meant && !(Array.isArray(config.states) || !config.states) ? words[meant]![0]! : state;
  const today = new Date().toISOString().slice(0, 10);
  // A narrative cell ("open (2026-12-03): acceptance: …") keeps its evidence: only the leading word changes, and its
  // date, if it has one, becomes today's.
  const lead = leadingState(before, words);
  const narrative = lead && before.trim().toLowerCase().replace(/^[*_]+/, "").replace(/[*_]+$/, "") !== lead.said
    ? new RegExp(`^(\\s*[*_]*)(${lead.said.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})([*_]*\\s*)(\\(\\d{4}-\\d{2}-\\d{2}\\))?`, "i").exec(before)
    : null;
  const dated = narrative
    ? `${narrative[1]}${word}${narrative[3]}${narrative[4] ? `(${today})` : ""}${before.slice(narrative[0].length)}`.trim()
    : /\(\d{4}-\d{2}-\d{2}\)\s*$/.test(before) ? `${word} (${today})` : word;
  return { path: item.source, next: setCell(text, item, "state", dated), description: `set ${id} state ${item.said ?? item.state} → ${word}${meant !== word ? ` (${meant})` : ""}` };
}

/** The fields grooming changes besides state (NS-190): priority, capability, owner. */
export const SETTABLE = ["pri", "capability", "owner"] as const;

/** Plans changing one field of an item, in place, on `written` (the file as already patched) when given. */
export async function planSetField(root: string, config: RegisterConfig = {}, id: string, field: (typeof SETTABLE)[number], value: string, written?: string): Promise<FilePatch> {
  const facts = await readRegister(root, config);
  const item = facts.items.find((i) => i.id === id);
  if (!item) throw new Error(`no item ${id}`);
  if (field === "pri" && !/^P[0-3]$/.test(value)) throw new Error(`priority ${value} is not P0–P3`);
  const text = written ?? (await Bun.file(`${root}/${item.source}`).text());
  const before = rawCell(text, item, field);
  return { path: item.source, next: setCell(text, item, field, value), description: `set ${id} ${field} ${before || "—"} → ${value}` };
}
