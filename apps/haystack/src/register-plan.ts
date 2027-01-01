// Changes to a register, planned: each returns the file as it would be, and writes nothing. An item is looked up through the reader (lookFor), which does not
// take one it could not read for one that is not there (NS-981).

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { dayOf } from "./calendar.ts";
import type { Item, RegisterRow } from "./register-item.ts";
import { ALIASES, escapeKinds, escapeMeta, FIELD, isCut, parseRegister, splitRow, tables, type Table } from "./register-parse.ts";
import { checkClosure, checklistKind, DEFAULT_KINDS, dispositionWord, leadingState, STATE_WORDS, stateOf, stateWords, priorityCell } from "./register-words.ts";
import { lookFor, readRegister, unreadWords } from "./register.ts";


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

/** Appends an item in the file's own shape: a table row, a checklist line, or a heading with its fields. `asked` is the kind that was asked for, if one was. */
export function insertRow(text: string, source: string, values: Record<string, string>, section?: string, kinds = DEFAULT_KINDS, asked?: string): string {
  if (!tables(text).length) {
    const rows = parseRegister(text, source);
    const last = rows.at(-1);
    if (last?.shape === "checklist") {
      const kind = asked && asked !== checklistKind(kinds) ? ` #${asked}` : "";
      const line = `- [ ] ${values.id} ${escapeKinds(escapeMeta(values.what!), kinds)}${kind}${values.pri ? ` ${values.pri}` : ""}${values.owner ? ` @${values.owner}` : ""}`;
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
  // A table with no place for a kind takes it as a tag, as a checklist does (NS-1131); one that says nothing is a defect's.
  if (values.kind && values.kind !== "defect" && !target.header.some((h) => (ALIASES[h] ?? h) === "kind")) {
    const tags = target.header.some((h) => (ALIASES[h] ?? h) === "tags");
    values = tags ? { ...values, tags: `${values.tags ?? ""} #${values.kind}`.trim() } : { ...values, what: `${values.what} #${values.kind}` };
  }
  if (values.pri) values = { ...values, ...priorityIn(target.header, text, source, values.pri) };
  const row = `| ${target.header.map((h) => escapeCell(values[ALIASES[h] ?? h] ?? values[h] ?? "")).join(" | ")} |`;
  const lines = text.split("\n");
  insertLine(lines, target.end, row);
  return lines.join("\n");
}

/** A priority as the table writes it: in its priority column, or as a severity where it has only that, and in the words its rows use (NS-1162). */
function priorityIn(header: readonly string[], text: string, source: string, pri: string): { pri?: string; severity?: string } {
  const field = header.some((h) => ALIASES[h] === "pri") || !header.some((h) => ALIASES[h] === "severity") ? "pri" : "severity";
  const cells = parseRegister(text, source).flatMap((r) => Object.entries(r.cells).flatMap(([h, v]) => (ALIASES[h] === field && v ? [v] : [])));
  return { [field]: priorityCell(pri, cells, field === "severity") };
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

/** Plans adding an item. Refuses duplicate ids. */
export async function planAdd(
  root: string,
  config: RegisterConfig = {},
  values: { id: string; what: string; kind?: string; pri?: string; capability?: string; section?: string; source?: string; initiative?: string; needs?: string; owner?: string; lease?: { lane: string; prefix: string; from: number; to: number }[] },
): Promise<FilePatch> {
  const facts = await readRegister(root, config);
  if (!values.id && values.what && facts.unread.length) throw new Error(`the next free id is not known: ${unreadWords(facts)}`);
  // A row that no table holds has an id, and the end of the table is not where it seems (NS-1123).
  const cut = facts.faults.find(isCut);
  if (cut) throw new Error(`nothing is added: ${cut}`);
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
  return { path: source, next: insertRow(text, source, row, values.section, kinds, values.kind), description: `add ${values.id} to ${source}` };
}

/** An item a provider keeps is changed only through the repository's adapter. */
const kept = (item: Item) => {
  if (item.source.startsWith("provider:"))
    throw new Error(`${item.id} is kept by ${item.source} where it lives; name an adapter ([register] adapter) to change it`);
};

/** The item to change; throws when there is none, or it is kept elsewhere. */
const writable = async (root: string, config: RegisterConfig, id: string): Promise<Item> => writableIn(await readRegister(root, config), id);

function writableIn(register: Awaited<ReturnType<typeof readRegister>>, id: string): Item {
  const item = lookFor(register, id);
  if (!item) throw new Error(`no item ${id}`);
  // Which of the two is meant is not hs's to guess: the first was changed, and nothing said so (NS-1164).
  const twice = register.faults.find((f) => f.includes(`: duplicate id ${id} (first at `));
  if (twice) throw new Error(`${id} is there more than once: ${item.source}:${item.line} and ${twice.split(": duplicate id ")[0]}; give one of them another id, then change it`);
  kept(item);
  return item;
}

/**
 * The repository's word for a state asked for by hs's own: the first it gives in [register] states. Work that is done is not closed with a word for work that was
 * refused ("won't do", "duplicate"): where only such are given, it is the closed word most of its items have, or "closed" (NS-1112).
 */
function wordFor(meant: string, config: RegisterConfig, words: Record<string, string[]>, items: readonly Item[]): string {
  const given = Array.isArray(config.states) ? [] : (config.states?.[meant] ?? []);
  if (!given.length) return words[meant]![0]!;
  const done = (w: string) => meant !== "closed" || !dispositionWord(w) || dispositionWord(w) === "delivered";
  const own = given.find(done);
  if (own) return own.toLowerCase();
  const used = Map.groupBy(items.flatMap((i) => (i.state === meant ? [i.said ?? i.state] : [])).filter(done), (w) => w);
  return [...used].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? meant;
}

/** Plans changing an item's state. */
export async function planSetState(root: string, config: RegisterConfig = {}, id: string, state: string, written?: string, reason?: string): Promise<FilePatch> {
  const register = await readRegister(root, config);
  const item = writableIn(register, id);
  const words = stateWords(config);
  const meant = stateOf(state, words);
  if (!meant) throw new Error(`unknown state ${state} (expected ${Object.keys(words).join(", ")}, or a word for one in [register] states)`);
  checkClosure(id, state, reason, words);
  // Written in the repository's words: "closed" becomes its first word for closed ("fixed"), and a cell that carried
  // a date ("open (2026-11-02)") carries today's.
  const text = written ?? (await Bun.file(`${root}/${item.source}`).text());
  const before = rawCell(text, item, "state");
  const word = state.toLowerCase() === meant ? (config.states && !Array.isArray(config.states) ? wordFor(meant, config, words, register.items) : state) : state;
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
  const row = parseRegister(text, item.source).find((r) => r.line === item.line);
  const asWritten = field === "pri" && row && row.shape !== "checklist" ? Object.entries(priorityIn(Object.keys(row.cells), text, item.source, value))[0]! : undefined;
  const [place, cell] = (asWritten ?? [field, value]) as ["pri" | "severity", string];
  const before = rawCell(text, item, place);
  if (cell !== value) return { path: item.source, next: setCell(text, item, place, cell), description: `set ${id} ${field} ${before || "—"} → ${cell} (${value})` };
  return { path: item.source, next: setCell(text, item, place, value), description: `set ${id} ${field} ${before || "—"} → ${value}` };
}
