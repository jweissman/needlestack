// NS-541: an adopter's own landing queue, shown beside hs's. `[landing.external] command` prints JSON (docs/haystack/landing.md,
// "An external queue"); hs reads it and says what needs a person. Read only: nothing here writes to that queue.

import { commandText, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { shell } from "./execute.ts";

export interface ExternalEntry { tag: string; sha: string; state: "queued" | "gating" | "landed" | "failed"; at?: string; worktree?: string; note?: string }
export interface ExternalQueue {
  entries: ExternalEntry[];
  watcher?: { alive: boolean; pid?: number; since?: string };
  locks?: { path: string; holder?: string; alive?: boolean }[];
  nightly?: { status: "green" | "red" | "unknown"; since?: string; url?: string };
  main?: { status: "green" | "red" | "unknown" };
}
export interface Alert { kind: "failed" | "watcher" | "lock" | "nightly" | "main"; what: string; next: string }
export type ExternalView = { command: string; ok: true; queue: ExternalQueue; alerts: Alert[] } | { command: string; ok: false; error: string };

const STATES = ["queued", "gating", "landed", "failed"];
const STATUS = ["green", "red", "unknown"];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (v: unknown) => typeof v === "string";

/** The contract's shape, or why the text is not it. */
export function parseExternal(text: string): ExternalQueue | string {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return `not JSON (${text.trim().slice(0, 60) || "empty output"})`;
  }
  if (!isObj(j) || !Array.isArray(j.entries)) return 'JSON has no "entries" list';
  for (const [n, e] of j.entries.entries()) {
    if (!isObj(e) || typeof e.tag !== "string" || typeof e.sha !== "string" || !STATES.includes(e.state as string)) return `entry ${n + 1} needs tag, sha and a state of ${STATES.join("|")}`;
    for (const k of ["at", "worktree", "note"]) if (e[k] !== undefined && !optStr(e[k])) return `entry ${n + 1}: ${k} must be text`;
  }
  const w = j.watcher;
  if (w !== undefined && (!isObj(w) || typeof w.alive !== "boolean")) return 'watcher needs "alive": true|false';
  if (j.locks !== undefined && (!Array.isArray(j.locks) || j.locks.some((l) => !isObj(l) || typeof l.path !== "string" || (l.alive !== undefined && typeof l.alive !== "boolean")))) return "each lock needs a path (and alive, if given, true|false)";
  for (const k of ["nightly", "main"]) {
    const v = j[k];
    if (v !== undefined && (!isObj(v) || !STATUS.includes(v.status as string))) return `${k} needs a status of ${STATUS.join("|")}`;
  }
  return j as unknown as ExternalQueue;
}

/** What needs a person, in the order a person should read it. Each says one next step. */
export function externalAlerts(q: ExternalQueue): Alert[] {
  const out: Alert[] = [];
  q.entries.forEach((e, n) => {
    if (e.state !== "failed" || q.entries.slice(n + 1).some((l) => l.tag === e.tag)) return;
    out.push({ kind: "failed", what: `${e.tag} failed, not requeued or retired${e.at ? ` (${e.at})` : ""}${e.note ? `: ${e.note}` : ""}`, next: `look at why it failed, then requeue ${e.tag} or retire it from the queue file` });
  });
  const waiting = q.entries.filter((e) => e.state === "queued" || e.state === "gating");
  if (q.watcher && !q.watcher.alive && waiting.length) {
    const held = (q.locks ?? []).map((l) => l.path);
    out.push({
      kind: "watcher",
      what: `watcher is not running while ${waiting.map((e) => `${e.tag} ${e.state}`).join(", ")}${q.watcher.pid ? ` (was pid ${q.watcher.pid}${q.watcher.since ? `, since ${q.watcher.since}` : ""})` : ""}${held.length ? `; locks held: ${held.join(", ")}` : ""}`,
      next: "restart the watcher; a lock listed with a dead holder is safe to clear first",
    });
  }
  for (const l of q.locks ?? []) if (l.alive === false) out.push({ kind: "lock", what: `lock ${l.path}: its holder (${l.holder ?? "unknown"}) is not alive; safe to clear`, next: `remove ${l.path}, then restart the watcher` });
  if (q.nightly?.status === "red" && q.main?.status === "green") out.push({ kind: "nightly", what: `nightly red${q.nightly.since ? ` since ${q.nightly.since}` : ""}; push CI green${q.nightly.url ? ` (${q.nightly.url})` : ""}`, next: "open the nightly run and fix or revert what it found; push CI will not show it" });
  if (q.main?.status === "red") out.push({ kind: "main", what: "main is red: the queue stops; only mend lines land", next: "mend or revert main, or queue a line tagged mend" });
  return out;
}

/** Runs the declared command (never writes; a timeout kills it) and reads what it printed. */
export async function readExternal(root: string, config: HaystackConfig): Promise<ExternalView | undefined> {
  const ext = config.landing?.external;
  if (!ext?.command) return undefined;
  const command = commandText(ext.command);
  const secs = typeof ext.timeout === "number" && ext.timeout > 0 ? ext.timeout : 30;
  try {
    const r = await shell(ext.command, root, {}, undefined, undefined, secs);
    if (r.timedOut) return { command, ok: false, error: r.timedOut };
    if (r.exitCode !== 0) return { command, ok: false, error: `exit ${r.exitCode}${r.stderr?.length ? `: ${r.stderr.slice(-2).join(" · ").slice(0, 200)}` : ""}` };
    const q = parseExternal(r.stdout);
    return typeof q === "string" ? { command, ok: false, error: q } : { command, ok: true, queue: q, alerts: externalAlerts(q) };
  } catch (e) {
    return { command, ok: false, error: (e as Error).message };
  }
}

export function renderExternal(v: ExternalView): string {
  if (!v.ok) return `external queue: ${v.command} failed: ${v.error}`;
  const out: string[] = [];
  if (v.alerts.length) {
    out.push("needs a person:");
    for (const a of v.alerts) out.push(`  ! ${a.what}`, `    next: ${a.next}`);
  }
  out.push(`external queue (${v.command})${v.queue.entries.length ? "" : ": empty"}`);
  for (const e of v.queue.entries) out.push(`  ${e.state.padEnd(7)} ${e.tag}  ${e.sha.slice(0, 8)}${e.at ? `  ${e.at}` : ""}${e.note ? `  ${e.note}` : ""}`);
  const w = v.queue.watcher;
  if (w) out.push(`  watcher: ${w.alive ? "running" : "not running"}${w.pid ? ` (pid ${w.pid})` : ""}`);
  return out.join("\n");
}
