// What changed that someone should hear about (NS-381): hs stats attention --changes NAME. The feed says how things stand; this
// says only what is different since NAME last asked, so a hook, a schedule or an agent's client can ask often and stay quiet.
//
// Material: open P0 or P1 work, a landing waiting for approval, trunk red, a queue entry held, failed or remote-red, a
// gate's word, a provider whose last attempt failed or whose accepted result is behind, and the mission's targets all holding,
// and an open item taken out of the plan's supported slice (NS-376: a slice is never narrowed in silence).
// Nothing else is: no counts, no ages, no ranking. Each has a key and a state, and a transition is a state that differs.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Briefing } from "./briefing.ts";
import { haystackDir, localState } from "./ledger.ts";
import type { Item } from "./register.ts";

/** A landing that only a person's word lets through: what it changes, and the branch it is on. */
export interface Approval {
  ref: string;
  landing: string;
  at: string;
  status: "config-refused" | "reverts-refused";
  what: string[];
}

/** One thing worth telling: the state it is in, in a word, and the line that says so. A quiet state is told only when it ends a loud one. */
export interface Material {
  state: string;
  says: string;
  quiet?: true;
  /** What to say when it is gone, for a quiet thing whose going is the news. */
  ends?: string;
  next?: string;
}
export type Materials = Record<string, Material>;

export interface Change {
  key: string;
  from: string | null;
  to: string | null;
  says: string;
  next?: string;
}

const cut = (s: string, n = 100) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function materialsOf(s: { items: Item[]; approvals: Approval[]; briefing: Briefing; queue: { id: string; state: string; why?: string }[]; providers?: string; slice?: { name: string; members: string[] }; mission?: { id: string; name?: string; holding: { held: number; total: number } } }): Materials {
  const m: Materials = {};
  for (const i of s.items)
    if ((i.state === "open" || i.state === "active") && i.kind !== "initiative" && /^P[01]$/i.test(i.pri)) m[`item:${i.id}`] = { state: i.pri.toUpperCase(), says: `${i.pri.toUpperCase()} ${i.id}: ${cut(i.what)}`, next: `hs register show ${i.id}` };
  for (const a of s.approvals) m[`approval:${a.ref}`] = { state: a.landing, says: `${a.ref} waits for a person's approval: ${a.status === "config-refused" ? "it loosens the landing gate" : "it deletes files trunk touched lately"}`, next: `hs land ${a.ref} --dry-run` };
  // Unknown is not green: it neither raises the alarm nor ends it, so it is left out and the last word stands (see changesBetween).
  if (s.briefing.trunk.state !== "unknown") m.trunk = s.briefing.trunk.state === "red" ? { state: "red", says: `trunk is red: ${s.briefing.trunk.why}`, next: "hs landing queue" } : { state: "green", says: "trunk is green", quiet: true };
  for (const q of s.queue) if (["held", "failed", "remote-red"].includes(q.state)) m[`queue:${q.id}`] = { state: q.state, says: `queue: ${q.id} is ${q.state}${q.why ? ` (${cut(q.why, 70)})` : ""}`, next: "hs landing queue" };
  for (const g of s.briefing.gates) if (g.outcome !== "unknown") m[`gate:${g.name}`] = { state: g.outcome, says: `${g.name === "verify" ? "hs verify" : `gate ${g.name}`} ${g.outcome} at ${g.revision}`, ...(g.outcome === "holds" ? { quiet: true as const } : { next: g.name === "verify" ? "hs verify" : `hs gate ${g.name}` }) };
  for (const w of (s.providers ?? "").split("; ").filter(Boolean)) m[w.split(":")[0]!] = { state: w.includes("the last attempt failed") ? "failed" : "behind", says: cut(w, 140), next: "hs verify" };
  const state = new Map(s.items.map((i) => [i.id, i.state]));
  if (s.slice) m[SLICE_READ] = { state: "read", says: "", quiet: true };
  for (const id of s.slice?.members ?? []) {
    const open = state.has(id) && state.get(id) !== "closed";
    m[`slice:${id}`] = { state: "in", quiet: true, says: `${id} is in the slice ${s.slice!.name}`, ...(open ? { ends: `the slice ${s.slice!.name} no longer holds ${id}, which is still open` } : {}) };
  }
  if (s.mission?.holding.total) {
    const { held, total } = s.mission.holding;
    m[`mission:${s.mission.id}`] = held === total ? { state: "ready", says: `mission ${s.mission.name ?? s.mission.id}: all ${total} targets hold`, next: "hs mission" } : { state: "not ready", says: `mission ${s.mission.name ?? s.mission.id}: ${held} of ${total} targets hold`, quiet: true };
  }
  return m;
}

/** Keys whose absence means "could not tell", so the last word about them stands: trunk, a gate, and the slice's items when no plan was read. */
const lasts = (key: string, now: Materials) => key === "trunk" || key.startsWith("gate:") || (key.startsWith("slice:") && !(SLICE_READ in now));
const SLICE_READ = "slice";

/** Pure: what to tell someone who was last told `told`, and what they have been told after that. */
export function changesBetween(told: Materials, now: Materials): { changes: Change[]; told: Materials } {
  const changes: Change[] = [];
  const kept: Materials = {};
  for (const [key, m] of Object.entries(now)) {
    kept[key] = m;
    const was = told[key];
    if (was?.state === m.state || (m.quiet && (!was || was.quiet))) continue;
    changes.push({ key, from: was?.state ?? null, to: m.state, says: m.says, ...(m.next ? { next: m.next } : {}) });
  }
  for (const [key, was] of Object.entries(told)) {
    if (key in now) continue;
    if (lasts(key, now)) kept[key] = was;
    else if (was.ends) changes.push({ key, from: was.state, to: null, says: was.ends });
    else if (!was.quiet) changes.push({ key, from: was.state, to: null, says: `over: ${was.says}` });
  }
  return { changes, told: kept };
}

const FILE = "told.json";
const NAME = /^[\w.-]{1,40}$/;

/** What NAME has not been told yet; afterwards it has. Kept in this clone's local state, so nothing is written to the repository. */
export function tell(root: string, name: string, now: Materials): Change[] {
  if (!NAME.test(name)) throw new Error("--changes wants a name of letters, digits, dots, dashes or underscores: who is told, such as slack or morning");
  const all = readTold(root);
  const { changes, told } = changesBetween(Object.hasOwn(all, name) ? all[name]! : {}, now);
  if (!haystackDir(root)) return changes; // --pure keeps nothing: everything is news
  const path = localState(root, FILE);
  writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify({ ...all, [name]: told }));
  renameSync(`${path}.${process.pid}.tmp`, path);
  return changes;
}

function readTold(root: string): Record<string, Materials> {
  try {
    const got = JSON.parse(readFileSync(localState(root, FILE), "utf8"));
    return got && typeof got === "object" ? got : {};
  } catch {
    return {};
  }
}

export const renderChanges = (changes: Change[]): string => changes.map((c) => `${c.says}${c.next ? `  → ${c.next}` : ""}`).join("\n");
