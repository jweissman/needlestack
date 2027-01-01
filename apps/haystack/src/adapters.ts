// Register changes, in one place (NS-274). By default hs edits the register's Markdown itself: a cell in place, a row
// in its table. A repository with filing rules of its own (defects here, wanted behaviour there, ids by area) names an
// adapter instead, a provider's `patch` command:
//
//   [register]
//   adapter = "filing"
//   [provider.filing]
//   patch = "bun script/register-adapter.ts"
//
// hs asks in normalized terms (HAYSTACK_REQUEST, JSON):
//   { "schema": 1, "op": "add", "item": { "what": "…", "kind": "defect", "pri": "P2", "capability": "travel" } }
//   { "schema": 1, "op": "set", "id": "MG-1", "fields": { "state": "closed" } }
// and the adapter answers with whole files, or a refusal:
//   { "schema": 1, "files": [{ "path": "doc/buglist.md", "next": "…" }], "ids": ["MG-9"] }
//   { "schema": 1, "error": "say which capability: it decides the table and the id" }
//
// hs never takes the answer on trust. Paths must stay inside the repository (never .git or .haystack), and the
// patched register is read back in memory: an add must appear exactly once and a set must say what was asked, or
// nothing is written. A dry run shows every file; applying is a separate, explicit step.

import { isAbsolute, normalize as normalizePath } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { expandSources, providerRows, readRegister, type Item, type RegisterRow } from "./register.ts";
import { normalize, parseRegister, aliasOf as ALIAS_OF } from "./register-parse.ts";
import { planAdd, planSetField, planSetReason, planSetState, SETTABLE, type FilePatch } from "./register-plan.ts";
import { checkClosure, stateOf, stateWords } from "./register-words.ts";

export type Change =
  | { op: "add"; item: { id?: string; what: string; kind?: string; pri?: string; capability?: string; section?: string; source?: string; initiative?: string; needs?: string; owner?: string; /** The lane's leased ranges (NS-438); an adapter files by its own rules and never sees them. */ lease?: { lane: string; prefix: string; from: number; to: number }[]; /** Fields nobody gave and hs filled in: one the table has no place for is left out, not refused. */ guessed?: string[] } }
  | { op: "set"; id: string; fields: { state?: string; pri?: string; capability?: string; owner?: string; what?: string; reason?: string } };

export interface ChangePlan {
  files: { path: string; next: string }[];
  /** The ids the change made or touched. */
  ids: string[];
  description: string;
  /** The adapter that planned it, when one did. */
  adapter?: string;
  /** What changes, line by line, per file: the destination and the lines removed and added (NS-424). */
  diff: FileDiff[];
}

export interface FileDiff {
  path: string;
  /** 1-based line of the first changed line. */
  line: number;
  /** The section the item sits in, when it has one. */
  section?: string;
  created?: boolean;
  removed: string[];
  added: string[];
}

/** The changed lines of one file: what is common at both ends is left out. */
export function diffText(path: string, before: string | undefined, next: string): FileDiff {
  const a = before === undefined ? [] : before.split("\n");
  const b = next.split("\n");
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  return { path, line: p + 1, removed: a.slice(p, a.length - q), added: b.slice(p, b.length - q), ...(before === undefined ? { created: true } : {}) };
}

export type Runner = (command: string, env: Record<string, string>, timeout?: number) => Promise<{ exitCode: number; stdout: string; tail: string[]; timedOut?: string }>;

/** Plans a register change: through the repository's adapter when it names one, else in place. Writes nothing. */
export async function planChange(root: string, config: HaystackConfig, change: Change, run?: Runner): Promise<ChangePlan> {
  const adapter = (config.register as { adapter?: string } | undefined)?.adapter;
  if (change.op === "set" && change.fields.reason) checkClosure(change.id, change.fields.state ?? "", change.fields.reason, stateWords(config.register));
  if (adapter) return planByAdapter(root, config, adapter, change, run);
  if (change.op === "add") {
    const p = await planAdd(root, config.register, { ...change.item, id: change.item.id ?? "" });
    return checked(root, config, change, [{ path: p.path, next: p.next }], [/add (\S+)/.exec(p.description)?.[1] ?? change.item.id ?? ""], p.description);
  }
  let patch: FilePatch | undefined = change.fields.state ? await planSetState(root, config.register, change.id, change.fields.state, undefined, change.fields.reason) : undefined;
  for (const field of SETTABLE) {
    const value = change.fields[field];
    if (value === undefined) continue;
    const next = await planSetField(root, config.register, change.id, field, value, patch?.next);
    patch = { ...next, description: patch ? `${patch.description}; ${next.description.replace(`set ${change.id} `, "")}` : next.description };
  }
  if (!patch) throw new Error("a change sets --state, --pri, --capability, --owner or --what (and --reason to say why, or --duplicate-of ID, with a state)");
  if (change.fields.reason && !change.fields.state) {
    const next = await planSetReason(root, config.register, change.id, change.fields.reason, patch.next);
    patch = { ...next, description: `${patch.description}; reason: ${change.fields.reason.replace(/\s+/g, " ").trim()}` };
  }
  return checked(root, config, change, [{ path: patch.path, next: patch.next }], [change.id], patch.description);
}

/**
 * The one place a planned change is checked before it is shown or written (NS-424): the patched files are read back in
 * memory, every field the person asked for must read back as asked, and every other item must be as it was. A field the
 * format cannot hold is refused, with what to do about it; nothing is dropped silently.
 */
async function checked(root: string, config: HaystackConfig, change: Change, files: { path: string; next: string }[], ids: string[], description: string, adapter?: string): Promise<ChangePlan> {
  const { rows, items } = await readAfter(root, config, files);
  const before = await readRegister(root, config.register);
  const problem = readBack(change, ids, before.items, items, config, rows, !!adapter);
  if (problem) throw new Error(adapter ? `adapter ${adapter}'s patch does not read back as asked: ${problem}; nothing written` : `${problem}; nothing written`);
  const touched = items.find((i) => i.id === (change.op === "add" ? ids[0] : change.id));
  const diff = await Promise.all(
    files.map(async (f) => {
      const d = diffText(f.path, await Bun.file(`${root}/${f.path}`).text().catch(() => undefined), f.next);
      return touched?.source === f.path && touched.section ? { ...d, section: touched.section } : d;
    }),
  );
  return { files, ids, description, diff, ...(adapter ? { adapter } : {}) };
}

/** The register as the patched files would leave it, read in memory. */
async function readAfter(root: string, config: HaystackConfig, files: { path: string; next: string }[]): Promise<{ rows: RegisterRow[]; items: Item[] }> {
  const sources = [...new Set([...expandSources(root, config.register?.sources), ...files.filter((f) => (config.register?.sources ?? []).some((g) => new Bun.Glob(g).match(f.path))).map((f) => f.path)])];
  // A provider's items are read as they were: the provider re-reads its own files when it next runs.
  const rows = (
    await Promise.all(
      sources.map(async (s) =>
        s.startsWith("provider:") ? ((await providerRows(root, s)) ?? []) : parseRegister(files.find((f) => f.path === s)?.next ?? (await Bun.file(`${root}/${s}`).text().catch(() => "")), s),
      ),
    )
  ).flat();
  return { rows, items: normalize(rows, config.register).items };
}

async function planByAdapter(root: string, config: HaystackConfig, name: string, change: Change, run?: Runner): Promise<ChangePlan> {
  const p = (config as { provider?: Record<string, { patch?: string; timeout?: number }> }).provider?.[name];
  if (!p?.patch) throw new Error(`[register] adapter = "${name}", but [provider.${name}] has no patch command`);
  if (!run) throw new Error("an adapter needs a runner");
  const r = await run(p.patch, { HAYSTACK_REQUEST: JSON.stringify({ schema: 1, ...(change.op === "add" ? { op: "add", item: { ...change.item, lease: undefined, guessed: undefined } } : change) }) }, p.timeout);
  if (r.timedOut || r.exitCode !== 0) throw new Error(`adapter ${name} ${r.timedOut ?? `exited ${r.exitCode}`}: ${r.tail.slice(-2).join(" ")}`);
  let answer: { schema?: unknown; files?: unknown; ids?: unknown; error?: unknown };
  try {
    answer = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
  } catch {
    throw new Error(`adapter ${name} printed no JSON answer`);
  }
  if (answer.schema !== 1) throw new Error(`adapter ${name}: answer schema ${JSON.stringify(answer.schema)} is not 1`);
  if (typeof answer.error === "string") throw new Error(`adapter ${name} refused: ${answer.error}`);
  if (!Array.isArray(answer.files) || !answer.files.length) throw new Error(`adapter ${name} changed no file`);
  const files = (answer.files as { path?: unknown; next?: unknown }[]).map((f) => {
    const path = String(f.path ?? "");
    const clean = normalizePath(path);
    if (!path || isAbsolute(path) || clean.startsWith("..") || /^(\.git|\.haystack)(\/|$)/.test(clean)) throw new Error(`adapter ${name} may not write ${path || "a file with no path"}`);
    if (typeof f.next !== "string") throw new Error(`adapter ${name}: ${path} has no text`);
    return { path: clean, next: f.next };
  });
  const ids = Array.isArray(answer.ids) ? answer.ids.map(String) : change.op === "set" ? [change.id] : [];
  return checked(root, config, change, files, ids, `${change.op === "add" ? `add ${ids.join(" ")}` : `set ${change.id} ${Object.entries(change.fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k} ${v}`).join(", ")}`} through adapter ${name}: ${files.map((f) => f.path).join(", ")}`, name);
}

const flat = (v: string) => v.replace(/\s+/g, " ").trim();
const words = (v: string | undefined) => (v ?? "").split(/[\s,]+/).filter(Boolean).sort().join(" ");

/** A row with no place for this field: a checklist line (which holds a kind, as a tag), or a table without the column. */
function noPlace(flag: string, row: RegisterRow | undefined): boolean {
  if (row?.shape === "checklist") return flag !== "kind";
  return (!row?.shape || row.shape === "table") && !Object.keys(row?.cells ?? {}).some((h) => h !== "__width" && (h === flag || ALIAS_OF(h) === flag || (flag === "pri" && ALIAS_OF(h) === "severity")));
}

/** Why a requested field did not survive, in terms of the shape it was written into. */
function cannotHold(id: string, flag: string, row: RegisterRow | undefined, got: string, want: string): string {
  if (row?.shape === "checklist") return `--${flag}: a checklist line holds only a state, a kind (#tag), a priority (P0-P3) and an owner (@name); use a table, or leave --${flag} out`;
  if (noPlace(flag, row)) return `--${flag}: this table has no \`${flag}\` column; add one (| ${flag} |) or leave --${flag} out`;
  return `${id} ${flag} reads ${got || "nothing"}, not ${want}`;
}

/**
 * What a change must look like once read back; undefined when it does. Every field asked for must read back with the
 * value asked for, and every item the change did not touch must be as it was (NS-424).
 */
export function readBack(change: Change, ids: string[], before: Item[], after: Item[], config: HaystackConfig, rows: RegisterRow[] = [], viaAdapter = false): string | undefined {
  const touched = new Set(change.op === "add" ? ids : [change.id]);
  const rowOf = (id: string) => rows.find((r) => r.cells.id === id);
  const keep = (xs: Item[]) => xs.filter((i) => !touched.has(i.id)).map(({ line: _line, ...rest }) => rest);
  const was = keep(before);
  const now = keep(after);
  for (let k = 0; k < was.length; k++) {
    if (JSON.stringify(was[k]) === JSON.stringify(now[k])) continue;
    return now.some((n) => n.id === was[k]!.id) ? `${was[k]!.id} changed, and nobody asked for that` : `${was[k]!.id} went missing`;
  }
  if (now.length > was.length) return `${now[was.length]!.id} appeared that nobody asked for`;
  if (change.op === "add") {
    if (ids.length !== 1) return "an add names one new id";
    const found = after.filter((a) => a.id === ids[0]);
    if (found.length !== 1) return `${ids[0]} appears ${found.length} times`;
    if (before.some((b) => b.id === ids[0])) return `${ids[0]} was already there`;
    const it = found[0]!;
    const row = rowOf(it.id);
    const asked = change.item;
    // A table with no kind column holds the kind as a tag at the end of the words (NS-1131).
    const tagged = asked.kind && noPlace("kind", row) ? `${asked.what.trim()} #${asked.kind}` : asked.what.trim();
    if (![asked.what.trim(), tagged].includes(it.what.trim())) return `${ids[0]} does not say what was asked`;
    const text: [string, string | undefined, string | undefined][] = [
      ["kind", asked.kind, it.kind], ["pri", asked.pri, it.pri], ["capability", asked.capability, it.capability], ["initiative", asked.initiative, it.initiative], ["owner", asked.owner, it.owner],
    ];
    for (const [flag, want, got] of text) if (want && (got ?? "").toLowerCase() !== want.toLowerCase() && !(asked.guessed?.includes(flag) && noPlace(flag, row))) return cannotHold(it.id, flag, row, got ?? "", want);
    if (asked.needs && words(asked.needs) !== words(it.needs.join(" "))) return cannotHold(it.id, "needs", row, it.needs.join(" "), asked.needs);
    if (asked.section && !it.section.toLowerCase().includes(asked.section.trim().toLowerCase()))
      return `--section: ${ids[0]} landed in ${it.section ? `"${it.section}"` : "no section"}, not "${asked.section}"; this ${row?.shape ?? "table"} file has no such section to put it in, so leave --section out`;
    if (asked.source && it.source !== asked.source) return `--source: ${ids[0]} was written to ${it.source}, not ${asked.source}`;
    return undefined;
  }
  const item = after.find((a) => a.id === change.id);
  // Kept by a provider: its new state shows when the provider next reads its files.
  if (item && (item as { source?: string }).source?.startsWith("provider:")) return undefined;
  // An item moved out of the register's sources (a record of closed items) counts as closed.
  if (!item) return change.fields.state && stateOf(change.fields.state, stateWords(config.register)) === "closed" ? undefined : `${change.id} is gone`;
  const row = rowOf(change.id);
  const { state, reason, ...rest } = change.fields;
  if (state && item.state !== stateOf(state, stateWords(config.register))) return `${change.id} reads ${item.state}, not ${state}`;
  if (reason) {
    if (row?.shape === "checklist") return `--reason: a checklist line cannot hold a reason (the line is only a box, a priority and an owner); close it without --reason (hs set ${change.id} --state ${state ?? "closed"} --apply), or say why in the commit or a note`;
    const cell = flat(row?.cells.state ?? row?.cells.status ?? "");
    if (!viaAdapter && !cell.includes(flat(reason).replace(/\|/g, "/"))) return `--reason: ${change.id}'s state cell would not keep the reason`;
  }
  for (const [k, v] of Object.entries(rest)) {
    if (v === undefined) continue;
    const got = String((item as unknown as Record<string, unknown>)[k] ?? "");
    if (k === "what" ? flat(got) !== flat(v).replace(/\|/g, "/") : got !== v) return cannotHold(change.id, k, row, got, v);
  }
  return undefined;
}
