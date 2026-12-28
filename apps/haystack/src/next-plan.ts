// An adopter's plan for `hs next` (NS-531). A repository that keeps its own planning views (a supported slice whose live
// defects gate a release, an active queue with owners and caps) declares one command that prints them:
//
//   [plan]
//   command = "bun examples/plan/kyrie-plan.ts doc/planning.json"
//   inputs = ["doc/planning.json"]     # the cache key: an unchanged plan is not run again
//   timeout = 30
//
// It prints { "slice"?: { name, members: [id], gate?: { pri: ["P0","P1"], kinds: ["defect"] } },
//             "queues"?: [{ name, limit?, entries: [{ id, owner?, accept? }] }], "recent"?: [id] }.
// hs reads it and ranks (after whatever is already urgent): the slice's live defects, then any other urgent defect (NS-571:
// a live P0, or one whose text holds a phrase listed in [plan] urgent), then the queues' open entries, first queue first, each queue's
// blockers by the open rows they unblock, then rows filed from recent asks, then the recent ids. Every pick says which
// rule chose it. Nothing here writes the register.

import { commandText, type Command, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { headOf } from "./head.ts";
import { shell } from "./shell.ts";
import { cached } from "./measure.ts";
import type { Item } from "./register.ts";
import { isDefect } from "./register-item.ts";

export interface PlanSlice {
  name: string;
  members: string[];
  gate: { pri: string[]; kinds?: string[] };
}
export interface PlanQueue {
  name: string;
  limit?: number;
  entries: { id: string; owner?: string; accept?: string }[];
}
export interface PlanView {
  slice?: PlanSlice;
  queues: PlanQueue[];
  recent: string[];
}
export interface PlanPick {
  id: string;
  /** The rule that chose it, in plain words. */
  why: string;
}

const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string" && s);

/** The plan's JSON, checked: a string naming the first thing wrong, or the view. */
export function parsePlan(text: string): PlanView | string {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return "it did not print JSON";
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "its output is not a JSON object";
  const o = raw as Record<string, unknown>;
  const view: PlanView = { queues: [], recent: [] };
  if (o.slice !== undefined) {
    const s = o.slice as Record<string, unknown> | null;
    if (!s || typeof s !== "object" || typeof s.name !== "string" || !strings(s.members)) return "slice needs a name and members (a list of ids)";
    const g = (s.gate ?? {}) as Record<string, unknown>;
    if ((g.pri !== undefined && !strings(g.pri)) || (g.kinds !== undefined && !strings(g.kinds))) return "slice.gate.pri and slice.gate.kinds are lists of words";
    view.slice = { name: s.name, members: s.members, gate: { pri: (g.pri as string[] | undefined) ?? ["P0", "P1"], ...(g.kinds ? { kinds: g.kinds as string[] } : {}) } };
  }
  if (o.queues !== undefined) {
    if (!Array.isArray(o.queues)) return "queues is not a list";
    for (const q of o.queues as Record<string, unknown>[]) {
      if (!q || typeof q.name !== "string" || !Array.isArray(q.entries) || (q.limit !== undefined && typeof q.limit !== "number")) return "a queue needs a name, entries (a list) and a numeric limit if any";
      const entries: PlanQueue["entries"] = [];
      for (const e of q.entries as Record<string, unknown>[]) {
        if (!e || typeof e.id !== "string" || !e.id) return `queue ${q.name}: an entry has no id`;
        entries.push({ id: e.id, ...(typeof e.owner === "string" ? { owner: e.owner } : {}), ...(typeof e.accept === "string" ? { accept: e.accept } : {}) });
      }
      view.queues.push({ name: q.name, ...(q.limit !== undefined ? { limit: q.limit as number } : {}), entries });
    }
  }
  if (o.recent !== undefined) {
    if (!strings(o.recent)) return "recent is not a list of ids";
    view.recent = o.recent;
  }
  return view;
}

/** Runs the declared plan command (cached by its inputs and the revision): the view, or why there is none. */
export async function readPlan(ctx: { root: string; config: HaystackConfig }): Promise<{ view?: PlanView; failed?: string }> {
  const p = ctx.config.plan;
  if (!p?.command) return {};
  const fail = (why: string) => ({ failed: `plan command failed (${why}): showing today's ranking` });
  try {
    // The commit, not the run context's revision: that one asks git for the worktree's status, which `hs next` never needs (an edit shows in the inputs' digest).
    const revision = headOf(ctx.root) ?? "none";
    const { result } = await cached({ root: ctx.root, revision }, "plan", `${commandText(p.command)}#${revision}` as Command, { inputs: p.inputs }, async () => {
      const r = await shell(p.command!, ctx.root, {}, undefined, undefined, p.timeout);
      if (r.timedOut || r.exitCode !== 0) throw new Error(r.timedOut ?? `exited ${r.exitCode}: ${r.tail.slice(-1).join(" ")}`.trim());
      const view = parsePlan(r.stdout);
      if (typeof view === "string") throw new Error(view);
      return view;
    });
    return { view: result };
  } catch (e) {
    return fail((e as Error).message.replace(/\s+/g, " ").slice(0, 120));
  }
}

const live = (i: Item | undefined): i is Item => !!i && (i.state === "open" || i.state === "active");
const ASK = /asks\/(\d{4}-\d\d-\d\d)-[\w.-]+\.md/;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The ranked picks of a plan over the register: slice defects, then queue entries, then recent ids. */
export function planPicks(view: PlanView, items: Item[], urgentWords: string[] = []): PlanPick[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: PlanPick[] = [];
  const s = view.slice;
  if (s) {
    const pri = s.gate.pri.map((p) => p.toUpperCase());
    const gated = s.members
      .map((id) => byId.get(id))
      .filter(live)
      .filter((i) => pri.includes(i.pri.toUpperCase()) && (s.gate.kinds ? s.gate.kinds.includes(i.kind) : isDefect(i)))
      .sort((a, b) => a.pri.localeCompare(b.pri));
    const word = `${pri.join("/")} ${s.gate.kinds?.length === 1 ? s.gate.kinds[0] : "defect"}s`;
    for (const i of gated) out.push({ id: i.id, why: `in the slice ${s.name}: ${gated.length} live ${word}; ${i.pri} first: ${cut(i.what, 70)}` });
  }
  const have = () => new Set(out.map((p) => p.id));
  for (const i of items) {
    if (!live(i) || !isDefect(i) || have().has(i.id)) continue;
    const word = /^P0$/i.test(i.pri) ? "P0" : urgentWords.find((w) => i.what.toLowerCase().includes(w.toLowerCase()));
    if (word) out.push({ id: i.id, why: `urgent defect, displaces the queue (${word}): ${cut(i.what, 70)}` });
  }
  const unblocks = (id: string) => items.filter((i) => live(i) && i.needs.includes(id)).length;
  for (const q of view.queues) {
    const open = q.entries.filter((e) => live(byId.get(e.id))).sort((a, b) => unblocks(b.id) - unblocks(a.id));
    const full = q.limit !== undefined && open.length >= q.limit ? `; queue ${q.name} is full (${open.length}/${q.limit}): finish one before adding` : "";
    for (const e of open) {
      const said = [e.owner ? `owner ${e.owner}` : "", e.accept ? `done when ${e.accept}` : ""].filter(Boolean).join("; ");
      const n = unblocks(e.id);
      out.push({ id: e.id, why: `in queue ${q.name}${n ? `, unblocks ${n} open row${n === 1 ? "" : "s"}` : ""}${said ? `: ${cut(said, 150)}` : ""}${full}` });
    }
  }
  const asked = items.filter((i) => live(i) && !have().has(i.id) && ASK.test(i.what)).sort((a, b) => b.what.match(ASK)![1]!.localeCompare(a.what.match(ASK)![1]!));
  for (const i of asked) out.push({ id: i.id, why: `filed from the ask of ${i.what.match(ASK)![1]}, current direction: ${cut(i.what, 70)}` });
  for (const id of view.recent) if (live(byId.get(id))) out.push({ id, why: `named by a recent ask: ${cut(byId.get(id)!.what, 70)}` });
  return out;
}
