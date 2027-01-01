// A register file's text, taken apart: tables, checklists, headings and front matter become rows (bronze), and rows become items (silver). It opens no file.

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { hashtags, inOrder, type Item, type RegisterRow } from "./register-item.ts";
import { checklistKind, DEFAULT_KINDS, dispositionOfReason, dispositionWord, kindOfTag, leadingState, stateOf, stateWords, within, priorityOf } from "./register-words.ts";

export const ALIASES: Record<string, keyof Item> = {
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

export function splitRow(line: string): string[] {
  // Split on unescaped pipes; drop the outer empties.
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return cells.map((c) => c.trim().replace(/\\\|/g, "|"));
}

const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}/.test(line) && /^[\s|:-]+$/.test(line);

/** Bronze: parse; do not reinterpret. */
// Other shapes a register may take (NS-218), read in place like tables and written back the same way.
const CHECK = /^\s*[-*]\s+\[([ xX])\]\s+([A-Z][A-Z0-9]*-\d+)\b[:.\s—–-]*(.*)$/;

const ISSUE_HEADING = /^(#{2,6})\s+([A-Z][A-Z0-9]*-\d+)\b[:.\s—–-]*(.*)$/;

export const FIELD = /^\s*(?:[-*]\s+)?(?:\*\*)?([A-Za-z][A-Za-z _-]{0,24}?)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*?)\s*$/;

/** Words in a checklist title that would read as metadata, and the escape that keeps them words (NS-424). */
const META_ESCAPE = /(^|\s)\\(?=\(?P[0-3]\)?(?:\s|$)|@[\w.-]+)/g;

export const escapeMeta = (text: string) => text.replace(/(^|\s)(\(?P[0-3]\)?(?=\s|$)|@[\w.-]+)/g, "$1\\$2");

/** The same for a tag among the words that would say a kind (NS-1105). */
export const escapeKinds = (text: string, kinds: string[]) => text.replace(/(^|[\s(])#([A-Za-z][\w-]*)/g, (all, before: string, tag: string) => (kindOfTag(tag.toLowerCase(), kinds) ? `${before}\\#${tag}` : all));

const plainWords = (text: string) => text.replace(META_ESCAPE, "$1").replace(/(^|[\s(])\\(?=#[A-Za-z])/g, "$1").trim();

/** `- [ ] KS-1 what #tag P1 @dana`: the box is the state; a P-token is the priority; an @name the owner; a tag that is a kind, the kind. */
function checklistRow(line: string, n: number, source: string, section: string): RegisterRow | undefined {
  const m = CHECK.exec(line);
  if (!m) return undefined;
  let rest = m[3]!;
  const pri = /(?:^|\s)\(?(P[0-3])\)?(?=\s|$)/.exec(rest)?.[1];
  const owner = /(?:^|\s)@([\w.-]+)/.exec(rest)?.[1];
  rest = rest.replace(/(?:^|\s)\(?P[0-3]\)?(?=\s|$)/, "").replace(/(?:^|\s)@[\w.-]+/, "").trim();
  // Which tag says the kind is for the settings to say, so each is kept. One with only tags after it is a mark, not one of the words.
  const tagged = [...rest.matchAll(/(^|[\s(])#([A-Za-z][\w-]*)/g)].map((t) => {
    const end = t.index + t[0].length;
    const mark = t[1] !== "(" && /^(\s+#[A-Za-z][\w-]*)*\s*$/.test(rest.slice(end));
    return { tag: t[2]!.toLowerCase(), what: plainWords(mark ? rest.slice(0, t.index) + rest.slice(end) : rest) };
  });
  // A backslash before a P-token, @name or #kind keeps it as words (`\@scope/pkg`, `\P0`): the writer escapes them, and old lines have none.
  const cells: Record<string, string> = { id: m[2]!, what: plainWords(rest), state: m[1] === " " ? "open" : "closed" };
  if (pri) cells.pri = pri;
  if (owner) cells.owner = owner;
  return { source, line: n, section, cells, shape: "checklist", ...(tagged.length ? { tagged } : {}) };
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
export function normalize(rows: RegisterRow[], config: RegisterConfig = {}): { items: Item[]; faults: string[] } {
  const words = stateWords(config);
  const kinds = config.kinds ?? DEFAULT_KINDS;
  const faults: string[] = [];
  const seen = new Map<string, Item>();
  const items: Item[] = [];
  // Unknown states, one finding per state (R2 provider): the first sighting holds the place, the rest are counted.
  const unknown = new Map<string, { at: number; ids: string[]; where: string; near?: string }>();
  const strange = new Map<string, { at: number; ids: string[]; where: string }>(); // kinds nobody named, in the same way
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
    // A priority in words is read as P0 to P3, and a severity is one where no priority is given (NS-1162).
    item.pri = item.pri ? (priorityOf(item.pri) ?? item.pri) : (priorityOf(item.severity) ?? "");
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
    if (row.shape === "checklist") {
      // NS-1105: the line's tags stay its tags; the first that names a kind says the kind.
      const said = row.tagged?.find((t) => kindOfTag(t.tag, kinds));
      item.kind = said ? kindOfTag(said.tag, kinds)! : checklistKind(kinds);
      if (said) item.what = said.what;
    } else item.kind = (item.kind || item.tags.map((t) => kindOfTag(t, kinds)).find(Boolean) || "defect").toLowerCase(); // a table without the column says it by a tag (NS-1131)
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
    if (!kinds.includes(item.kind)) {
      // One word that 26 items use is one fault, not 26 (NS-1130).
      const seenKind = strange.get(item.kind);
      if (seenKind) seenKind.ids.push(item.id);
      else {
        strange.set(item.kind, { at: faults.length, ids: [item.id], where });
        faults.push("");
      }
    }
    const fixed = inOrder(item);
    seen.set(fixed.id, fixed);
    items.push(fixed);
  }
  // Where the settings have the key, a second line of it would break them all: the whole line is said, as it is to become (NS-1113).
  const own = config.states && !Array.isArray(config.states) ? config.states : {};
  const list = (of: readonly string[]) => `[${of.map((w) => JSON.stringify(w)).join(", ")}]`;
  const fixStates = (state: string) => {
    const line = `states = { ${Object.entries({ ...own, closed: [...(own.closed ?? []), state] }).map(([k, v]) => `${k} = ${list(v)}`).join(", ")} }`;
    return Object.keys(own).length ? `say which state it means: in .haystack, under [register], make the line that is there ${line}, or put it under open, active or held` : `say which state it means in .haystack: [register] ${line}, or open, active, held`;
  };
  for (const [state, u] of unknown) {
    const fix = u.near ? `did you mean "${u.near}"?` : fixStates(state);
    faults[u.at] =
      u.ids.length === 1
        ? `${u.where}: ${u.ids[0]} has unknown state "${state}" (${fix})`
        : `${u.where}: ${u.ids.length} items have unknown state "${state}", e.g. ${u.ids.slice(0, 3).join(", ")} (${fix})`;
  }
  for (const [kind, u] of strange) {
    const near = kinds.find((k) => k.length > 3 && within(kind, k, 2));
    const line = `kinds = ${list([...kinds, ...strange.keys()])}`;
    const fix = near ? `did you mean "${near}"?` : config.kinds ? `a kind of your own? in .haystack, under [register], make the line that is there ${line}` : `a kind of your own? say so in .haystack, under [register]: ${line}`;
    faults[u.at] = u.ids.length === 1 ? `${u.where}: ${u.ids[0]} has unknown kind "${kind}" (${fix})` : `${u.where}: ${u.ids.length} items have unknown kind "${kind}", e.g. ${u.ids.slice(0, 3).join(", ")} (${fix})`;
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

export interface Table {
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

const CONFLICT = "a merge conflict stands here unresolved";
const IN_NO_TABLE = "no table";
/** Is this fault one of `cutOff`: are there rows in a register file that nothing reads? */
export const isCut = (fault: string) => fault.includes(`: ${CONFLICT}`) || fault.includes(` ${IN_NO_TABLE}: line `);

/**
 * Rows that no table holds (NS-1123): a blank line, a line of text or a heading ends a table, and what stands below was read by nothing and missed by nobody.
 * One fault for each break, at the first row lost. In a file with a conflict only that is said. hsr finds the same (crates/hsr/src/register.rs, cut_off).
 */
export function cutOff(text: string, source: string): string[] {
  const lines = text.split(/\r?\n/);
  const conflicts = lines.flatMap((l, i) => (/^<{7}( |$)/.test(l) ? [`${source}:${i + 1}: ${CONFLICT}`] : []));
  if (conflicts.length) return conflicts;
  const out: string[] = [];
  let header: string[] = [];
  let inTable = false;
  let ended = 0;
  let lost: { line: number; id: string; rows: number } | undefined;
  const say = () => {
    if (lost) out.push(`${source}:${lost.line}: ${lost.id}${lost.rows > 1 ? ` and ${lost.rows - 1} more stand` : " stands"} in ${IN_NO_TABLE}: line ${ended} ends the one above, and what follows is not read`);
    lost = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.trim().startsWith("|")) {
      if (inTable) ended = i + 1;
      inTable = false;
      continue;
    }
    if (inTable) continue;
    const cells = splitRow(lines[i]!);
    if (isDivider(lines[i + 1] ?? "")) {
      say();
      header = cells.map((c) => c.toLowerCase());
      inTable = true;
      i++;
      continue;
    }
    const id = cells[header.indexOf("id")] ?? "";
    if (/^[A-Za-z][\w.-]*-\d+$/.test(id)) lost = lost ? { ...lost, rows: lost.rows + 1 } : { line: i + 1, id, rows: 1 };
  }
  say();
  return out;
}
