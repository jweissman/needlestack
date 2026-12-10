// What needs a person now (NS-322): one feed, decided by rules, not by a model. hs attention prints it; the
// steward's morning message, needle's orientation and the pals read the same answer. A model may put it in other
// words, but never decides what is on it.
//
// Needs you: checks that fail at this revision, stop-the-line work, a provider that failed, decisions that hold
// agent work, too many initiatives at once, and work that has waited past the review limit.
// Watching: the newest revision not yet checked, a provider's result that is behind, intake over budget, leftover
// working copies. Everything else is quiet, and the feed says so.
//
// It opens with the operator briefing (NS-369, briefing.ts): trunk, lanes, the landing queue, stale gates and the one
// next action, from files and receipts only.

import type { Finding } from "./doctor.ts";
import { verdictWords } from "./evidence.ts";

import { effectiveOf } from "./effective.ts";
import type { Item } from "./register.ts";
import { renderBriefing, type Briefing } from "./briefing.ts";

export interface Entry {
  says: string;
  /** The smallest command that acts on it. */
  next?: string;
}

export interface Attention {
  needs: Entry[];
  watching: Entry[];
  /** The operator briefing (NS-369): trunk, lanes, queue, gates and the one next action. Absent when only the feed is wanted. */
  briefing?: Briefing;
}

export interface Signals {
  /** The newest verify this clone recorded. */
  verify?: { status: string; outcome?: string; revision: string; at: string; behind_head: boolean; inputs_changed?: boolean; detail: string[]; counts?: { holds: number; fails: number; unknown: number; notRun: number } };
  /** Open P0 work (not initiatives, not held). */
  stopTheLine: { id: string; what: string }[];
  /** Decisions a person owns that hold agent work back. */
  decisions: { id: string; what: string; holds: number }[];
  /** The doctor's program constraints (initiatives, review, lanes, intake). */
  constraints: Finding[];
  /** What read-only views say about providers: behind HEAD, or the last attempt failed. */
  providers?: string;
  /** Register sources committed before and unreadable now (NS-421): the rest of this feed is read over partial data. */
  partial?: { source: string; why: string; restore: string }[];
  now: Date;
}

const ago = (at: string, now: Date) => {
  const h = Math.round((now.getTime() - new Date(at).getTime()) / 3_600_000);
  return h < 1 ? "just now" : h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};
const cut = (s: string, n = 110) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The feed, from the signals: the same signals always give the same feed. */
export function attention(s: Signals): Attention {
  const needs: Entry[] = [];
  const watching: Entry[] = [];
  const v = s.verify;
  // A fail-fast gate's skipped requirements are said as not run, apart from what held, failed or could not be told.
  const split = v?.counts?.notRun ? ` [${verdictWords({ ...v.counts, unknown: v.counts.unknown + v.counts.notRun })}]` : "";
  // NS-429: a receipt speaks for its revision. Once the worktree's inputs differ from the ones it saw, nothing is known of this tree.
  if (v?.inputs_changed && !v.behind_head) needs.push({ says: `Verification is out of date for this worktree: it changed since the last check (${v.status} at ${v.revision}, ${ago(v.at, s.now)}), so whether it holds now is unknown`, next: "hs verify" });
  else if (v && v.status !== "passed" && !v.behind_head) {
    const first = v.detail[0] ? `: ${cut(v.detail[0])}` : "";
    needs.push(
      v.outcome === "unknown"
        ? { says: `The checks could not run at this revision${first}${split}`, next: "hs verify" }
        : { says: `Checks fail at this revision${first}${v.detail.length > 1 ? ` (and ${v.detail.length - 1} more)` : ""}${split}`, next: "hs verify" },
    );
  }
  for (const p of s.partial ?? []) needs.push({ says: `The register is partial: ${p.source} is ${p.why}, so open work in it is not shown`, next: p.restore });
  for (const i of s.stopTheLine) needs.push({ says: `Stop the line: ${i.id} ${cut(i.what, 90)}`, next: `hs register --where "id = ${i.id}"` });
  const words = (s.providers ?? "").split("; ").filter(Boolean);
  for (const w of words.filter((w) => w.includes("the last attempt failed"))) needs.push({ says: cut(w, 140), next: "hs verify" });
  for (const d of s.decisions) needs.push({ says: `Decide ${d.id}: ${cut(d.what, 90)}${d.holds ? ` (holds ${d.holds} item${d.holds === 1 ? "" : "s"} back)` : ""}`, next: `hs register --where "id = ${d.id}"` });
  for (const f of s.constraints)
    if (f.verdict === "warn" && (f.check === "initiatives" || f.check === "review")) needs.push({ says: f.says, ...(f.next ? { next: f.next } : {}) });

  if (!v) watching.push({ says: "Nothing has checked this repository yet", next: "hs verify" });
  else if (v.behind_head) watching.push({ says: `The newest change is not checked yet (last check ${v.status} at ${v.revision}, ${ago(v.at, s.now)})`, next: "hs verify" });
  for (const w of words.filter((w) => !w.includes("the last attempt failed"))) watching.push({ says: cut(w, 140), next: "hs verify" });
  for (const f of s.constraints) if ((f.verdict === "warn" || f.verdict === "info") && (f.check === "intake" || f.check === "lanes")) watching.push({ says: f.says, ...(f.next ? { next: f.next } : {}) });
  return { needs, watching };
}

/** The feed for a person: numbered needs, then what is being watched, then the line that says the rest is quiet. */
export function renderAttention(a: Attention): string {
  const out: string[] = [];
  if (a.briefing) out.push(...renderBriefing(a.briefing), "");
  if (a.needs.length) {
    out.push("Needs you");
    a.needs.forEach((n, k) => out.push(`  ${k + 1}. ${n.says}${n.next ? `\n     → ${n.next}` : ""}`));
    out.push("");
  }
  if (a.watching.length) {
    out.push("Watching");
    for (const w of a.watching) out.push(`  - ${w.says}`);
    out.push("");
  }
  out.push(a.needs.length ? "Nothing else needs you." : "Nothing needs you.");
  return out.join("\n");
}

/** Open P0 work that stops the line: not an initiative, and not held, whether by its own state or its initiative's (NS-427). */
export function stopTheLineOf(items: Item[]): { id: string; what: string }[] {
  const eff = effectiveOf(items);
  return items.filter((i) => i.state !== "closed" && eff.get(i.id)!.state !== "held" && i.kind !== "initiative" && /^P0$/i.test(i.pri)).map((i) => ({ id: i.id, what: i.what }));
}

/** Reads the signals from this clone: stats (checks, decisions), the register, working copies and providers. */
export async function gatherAttention(ctx: import("./execute.ts").RunContext, now = new Date()): Promise<Attention> {
  const { stats } = await import("./stats.ts");
  const { programConstraints, limitsOf } = await import("./doctor.ts");
  const { listLanes } = await import("./lanes.ts");
  const { readAtlas } = await import("./facts.ts");
  const { readRegister } = await import("./register.ts");
  const s = await stats(ctx, { now });
  const { items, partial } = await readRegister(ctx.root, ctx.config.register);
  const lanes = await listLanes(ctx.root).catch(() => []);
  const providers = Object.keys(ctx.config.provider ?? {}).length ? (await readAtlas(ctx.root, ctx.config, items)).stale : undefined;
  const verify = s.gates.find((g) => g.capability === "verify");
  const stopTheLine = stopTheLineOf(items);
  const work = s.next.find((n) => n.for !== "human");
  const feed = attention({
    ...(verify ? { verify } : {}),
    stopTheLine,
    decisions: s.decisions.ids.map((id) => ({ id, what: s.next.find((n) => n.id === id)?.what ?? items.find((i) => i.id === id)?.what ?? "", holds: s.blockers.find((b) => b.id === id)?.blocks ?? 0 })),
    constraints: programConstraints(items, s.flow, lanes, limitsOf(ctx.config), now),
    ...(providers ? { providers } : {}),
    ...(partial.length ? { partial } : {}),
    now,
  });
  const { gatherBriefing } = await import("./briefing.ts");
  return { ...feed, briefing: await gatherBriefing(ctx, { stopTheLine, ...(work ? { work: { id: work.id, what: work.what } } : {}), now }) };
}
