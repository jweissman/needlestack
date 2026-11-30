// The register: Markdown tables are the database, git is its history. Haystack
// parses them (bronze), normalizes them (silver) and judges them (gold) without
// ever writing a derived value back as a second source of truth.
//
// Generalized from the Kyrie haystack: any Markdown table whose header has an
// `id` column is part of the register. Column names are matched loosely so a
// repository can keep its own words (status/state, title/what, priority/pri).

import type { RegisterConfig } from "../../protocol/src/index.ts";

export const DEFAULT_STATES = ["open", "active", "held", "closed"];
export const DEFAULT_KINDS = ["initiative", "defect", "requirement", "direction", "support"];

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
  state: string;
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
  section: string;
  source: string;
  line: number;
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
  const states = config.states ?? DEFAULT_STATES;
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
      section: row.section,
      source: row.source,
      line: row.line,
    };
    for (const [name, value] of Object.entries(row.cells)) {
      const field = ALIASES[name];
      if (field === "needs") item.needs = value.split(/[\s,]+/).filter(Boolean);
      else if (field && value) (item as unknown as Record<string, unknown>)[field] = value;
    }
    // A state may carry a date, as in "open (2026-11-30)".
    item.state = item.state.replace(/\s*\(.*\)\s*$/, "").toLowerCase();
    item.kind = (item.kind || "defect").toLowerCase();
    if (row.cells.__width) faults.push(`${where}: row has ${row.cells.__width} cells, header has fewer or more`);
    if (!item.id) {
      faults.push(`${where}: row has no id`);
      continue;
    }
    const prior = seen.get(item.id);
    if (prior) faults.push(`${where}: duplicate id ${item.id} (first at ${prior.source}:${prior.line})`);
    if (item.state && !states.includes(item.state)) faults.push(`${where}: ${item.id} has unknown state "${item.state}"`);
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
  const missing: string[] = [];
  for (const source of config.sources ?? []) {
    const file = Bun.file(`${root}/${source}`);
    if (!(await file.exists())) {
      missing.push(`${source}: register source does not exist`);
      continue;
    }
    rows.push(...parseRegister(await file.text(), source));
  }
  const facts = normalize(rows, config);
  return { items: facts.items, faults: [...missing, ...facts.faults] };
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
  return [i.id.padEnd(8), i.pri.padEnd(3), i.kind.padEnd(11), i.state.padEnd(7), (i.capability ?? "").padEnd(14), i.what]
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

export interface FilePatch {
  path: string;
  next: string;
  description: string;
}

/** Plans adding an item. Refuses duplicate ids. Nothing is written here. */
export async function planAdd(
  root: string,
  config: RegisterConfig = {},
  values: { id: string; what: string; kind?: string; pri?: string; capability?: string; section?: string; source?: string; initiative?: string; needs?: string; owner?: string },
): Promise<FilePatch> {
  const facts = await readRegister(root, config);
  if (!values.id || !values.what) throw new Error("id and what are required");
  if (facts.items.some((i) => i.id === values.id)) throw new Error(`${values.id} already exists`);
  const kind = values.kind ?? "defect";
  const kinds = config.kinds ?? DEFAULT_KINDS;
  if (!kinds.includes(kind)) throw new Error(`unknown kind ${kind} (expected ${kinds.join(", ")})`);
  const source = values.source ?? config.sources?.[0];
  if (!source) throw new Error("no register source configured in .haystack [register]");
  const text = await Bun.file(`${root}/${source}`).text();
  for (const ref of [values.initiative, ...(values.needs ?? "").split(/[\s,]+/)].filter(Boolean))
    if (!facts.items.some((i) => i.id === ref)) throw new Error(`${values.id} refers to unknown ${ref}`);
  const row = {
    id: values.id, what: values.what, kind, state: "open", pri: values.pri ?? "P2", capability: values.capability ?? "",
    initiative: values.initiative ?? "", needs: (values.needs ?? "").split(/[\s,]+/).filter(Boolean).join(" "), owner: values.owner ?? "",
  };
  return { path: source, next: insertRow(text, source, row, values.section), description: `add ${values.id} to ${source}` };
}

/** Plans changing an item's state. */
export async function planSetState(root: string, config: RegisterConfig = {}, id: string, state: string): Promise<FilePatch> {
  const facts = await readRegister(root, config);
  const item = facts.items.find((i) => i.id === id);
  if (!item) throw new Error(`no item ${id}`);
  const states = config.states ?? DEFAULT_STATES;
  if (!states.includes(state)) throw new Error(`unknown state ${state} (expected ${states.join(", ")})`);
  const text = await Bun.file(`${root}/${item.source}`).text();
  return { path: item.source, next: setCell(text, item, "state", state), description: `set ${id} state ${item.state} → ${state}` };
}
