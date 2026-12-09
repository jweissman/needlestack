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
import { expandSources, normalize, parseRegister, providerRows, planAdd, planSetField, planSetState, readRegister, SETTABLE, stateOf, stateWords, type FilePatch } from "./register.ts";

export type Change =
  | { op: "add"; item: { id?: string; what: string; kind?: string; pri?: string; capability?: string; section?: string; source?: string; initiative?: string; needs?: string; owner?: string; /** The lane's leased ranges (NS-438); an adapter files by its own rules and never sees them. */ lease?: { lane: string; prefix: string; from: number; to: number }[] } }
  | { op: "set"; id: string; fields: { state?: string; pri?: string; capability?: string; owner?: string; what?: string; reason?: string } };

export interface ChangePlan {
  files: { path: string; next: string }[];
  /** The ids the change made or touched. */
  ids: string[];
  description: string;
  /** The adapter that planned it, when one did. */
  adapter?: string;
}

export type Runner = (command: string, env: Record<string, string>, timeout?: number) => Promise<{ exitCode: number; stdout: string; tail: string[]; timedOut?: string }>;

/** Plans a register change: through the repository's adapter when it names one, else in place. Writes nothing. */
export async function planChange(root: string, config: HaystackConfig, change: Change, run?: Runner): Promise<ChangePlan> {
  const adapter = (config.register as { adapter?: string } | undefined)?.adapter;
  if (adapter) return planByAdapter(root, config, adapter, change, run);
  if (change.op === "add") {
    const p = await planAdd(root, config.register, { ...change.item, id: change.item.id ?? "" });
    return { files: [{ path: p.path, next: p.next }], ids: [/add (\S+)/.exec(p.description)?.[1] ?? change.item.id ?? ""], description: p.description };
  }
  let patch: FilePatch | undefined = change.fields.state ? await planSetState(root, config.register, change.id, change.fields.state, undefined, change.fields.reason) : undefined;
  for (const field of SETTABLE) {
    const value = change.fields[field];
    if (value === undefined) continue;
    const next = await planSetField(root, config.register, change.id, field, value, patch?.next);
    patch = { ...next, description: patch ? `${patch.description}; ${next.description.replace(`set ${change.id} `, "")}` : next.description };
  }
  if (!patch) throw new Error("a change sets --state, --pri, --capability, --owner or --what (and --reason, or --duplicate-of ID, with a state)");
  return { files: [{ path: patch.path, next: patch.next }], ids: [change.id], description: patch.description };
}

async function planByAdapter(root: string, config: HaystackConfig, name: string, change: Change, run?: Runner): Promise<ChangePlan> {
  const p = (config as { provider?: Record<string, { patch?: string; timeout?: number }> }).provider?.[name];
  if (!p?.patch) throw new Error(`[register] adapter = "${name}", but [provider.${name}] has no patch command`);
  if (!run) throw new Error("an adapter needs a runner");
  const r = await run(p.patch, { HAYSTACK_REQUEST: JSON.stringify({ schema: 1, ...(change.op === "add" ? { op: "add", item: { ...change.item, lease: undefined } } : change) }) }, p.timeout);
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
  // Read the patched register back, in memory: it must say what was asked.
  const sources = [...new Set([...expandSources(root, config.register?.sources), ...files.filter((f) => (config.register?.sources ?? []).some((g) => new Bun.Glob(g).match(f.path))).map((f) => f.path)])];
  // A provider's items are read as they were: the provider re-reads its own files when it next runs.
  const rows = await Promise.all(
    sources.map(async (s) =>
      s.startsWith("provider:") ? ((await providerRows(root, s)) ?? []) : parseRegister(files.find((f) => f.path === s)?.next ?? (await Bun.file(`${root}/${s}`).text().catch(() => "")), s),
    ),
  );
  const after = normalize(rows.flat(), config.register);
  const before = await readRegister(root, config.register);
  const problem = readBack(change, ids, before.items, after.items, config);
  if (problem) throw new Error(`adapter ${name}'s patch does not read back as asked: ${problem}; nothing written`);
  return { files, ids, description: `${change.op === "add" ? `add ${ids.join(" ")}` : `set ${change.id} ${Object.entries(change.fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k} ${v}`).join(", ")}`} through adapter ${name}: ${files.map((f) => f.path).join(", ")}`, adapter: name };
}

type Read = { id: string; state: string; what: string; pri?: string; capability?: string; owner?: string };

/** What a change must look like once read back; undefined when it does. */
export function readBack(change: Change, ids: string[], before: Read[], after: Read[], config: HaystackConfig): string | undefined {
  for (const b of before) if (!after.some((a) => a.id === b.id) && !(change.op === "set" && b.id === change.id)) return `${b.id} went missing`;
  if (change.op === "add") {
    if (ids.length !== 1) return "an add names one new id";
    const found = after.filter((a) => a.id === ids[0]);
    if (found.length !== 1) return `${ids[0]} appears ${found.length} times`;
    if (before.some((b) => b.id === ids[0])) return `${ids[0]} was already there`;
    if (found[0]!.what.trim() !== change.item.what.trim()) return `${ids[0]} does not say what was asked`;
    return undefined;
  }
  const item = after.find((a) => a.id === change.id);
  // Kept by a provider: its new state shows when the provider next reads its files.
  if (item && (item as { source?: string }).source?.startsWith("provider:")) return undefined;
  // An item moved out of the register's sources (a record of closed items) counts as closed.
  if (!item) return change.fields.state && stateOf(change.fields.state, stateWords(config.register)) === "closed" ? undefined : `${change.id} is gone`;
  const { state, reason: _reason, ...rest } = change.fields;
  if (state && item.state !== stateOf(state, stateWords(config.register))) return `${change.id} reads ${item.state}, not ${state}`;
  for (const [k, v] of Object.entries(rest)) if (v !== undefined && (item as Record<string, unknown>)[k] !== v) return `${change.id} ${k} reads ${String((item as Record<string, unknown>)[k])}, not ${v}`;
  return undefined;
}
