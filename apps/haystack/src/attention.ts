// What needs a person now (NS-322): one feed, decided by rules, not by a model. hs attention prints it; the
// steward's morning message, needle's orientation and the pals read the same answer. A model may put it in other
// words, but never decides what is on it.
//
// It answers three questions (NS-432), each line with its reason and the command that opens it:
// Needs you: checks that fail at this revision, stop-the-line work, a landing refused until a person approves it, a provider
// that failed, a person's open items (those that hold others back first), too many initiatives at once, and work that has
// waited past the review limit.
// Ready: the plan's first items, and whose the open work is: a named owner's, an agent's, a person's, nobody's.
// Just landed: what trunk took in the last day.
// Watching: the newest revision not yet checked, a provider's result that is behind, intake over budget, leftover
// working copies. Everything else is quiet, and the feed says so.
//
// It opens with the operator briefing (NS-369, briefing.ts): trunk, lanes, the landing queue, stale gates and the one
// next action, from files and receipts only.

import type { Finding } from "./doctor.ts";
import { verdictWords } from "./evidence.ts";

import { effectiveOf } from "./effective.ts";
import { gitText } from "./git.ts";
import { memoScope, prefetch, snapshotScope } from "./gitmemo.ts";
import type { Landing } from "./land.ts";
import { ownerless, type Item } from "./register.ts";
import type { Briefing } from "./briefing.ts";
import { clause, listed, type Aspect, type Frame } from "./frame.ts";

export interface Entry {
  says: string;
  /** The smallest command that acts on it. */
  next?: string;
}

/** Open work by whose it is (NS-432): a category is not a name, and no owner is neither. */
export interface Owners {
  /** `owner` names someone: how many each has. */
  named: Record<string, number>;
  agent: number;
  human: number;
  unassigned: number;
}

export interface Attention {
  needs: Entry[];
  /** The plan's first items, each with why it ranks there. Absent when there is none. */
  ready?: Entry[];
  owners?: Owners;
  /** What trunk took in the last day, newest first. Absent when nothing landed. */
  landed?: Entry[];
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
  /** Landings refused until a person approves, whose branch has not moved since. */
  approvals?: Approval[];
  /** Ranked work anyone may take, with the plan's reasons. */
  ready?: { id: string; what: string; owner?: string; reasons: string[] }[];
  owners?: Owners;
  landed?: { id: string; at: string; refs: string[]; closed: string[] }[];
  /** The doctor's program constraints (initiatives, review, lanes, intake). */
  constraints: Finding[];
  /** What read-only views say about providers: behind HEAD, or the last attempt failed. */
  providers?: string;
  /** Register sources committed before and unreadable now (NS-421): the rest of this feed is read over partial data. */
  partial?: { source: string; why: string; restore: string }[];
  now: Date;
}

/** A landing that only a person's word lets through: what it changes, and the branch it is on. */
export interface Approval {
  ref: string;
  landing: string;
  at: string;
  status: "config-refused" | "reverts-refused";
  what: string[];
}

/** A person's items named one by one; the rest are a count. */
const DECISIONS_SHOWN = 5;
const LANDED_SHOWN = 3;

/**
 * The refusals that still stand: for each branch its newest landing, when that one was refused until a person approves
 * and the branch is still at the commit it judged (`tipOf`). One that landed, moved or was refused for another reason since is not here.
 */
export function approvalsOf(receipts: Pick<Landing, "id" | "at" | "status" | "changes" | "config" | "reverts">[], tipOf: (branch: string) => string | undefined): Approval[] {
  const seen = new Set<string>();
  const out: Approval[] = [];
  for (const r of receipts) {
    if (r.status === "dry-run" || r.status === "nothing-to-land") continue;
    const fresh = r.changes.filter((c) => c.branch && !seen.has(c.branch));
    for (const c of fresh) seen.add(c.branch);
    if (r.status !== "config-refused" && r.status !== "reverts-refused") continue;
    const standing = fresh.filter((c) => c.tip && tipOf(c.branch) === c.tip);
    if (!standing.length) continue;
    const what = r.status === "config-refused" ? (r.config?.loosened ?? []) : (r.reverts?.files ?? []);
    out.push({ ref: standing.map((c) => c.lane ?? c.name).join(" "), landing: r.id, at: r.at, status: r.status, what });
  }
  return out;
}

export function ownersOf(open: Pick<Item, "owner">[]): Owners {
  const o: Owners = { named: {}, agent: 0, human: 0, unassigned: 0 };
  for (const { owner } of open) {
    const who = owner?.trim() ?? "";
    if (ownerless({ owner })) o.unassigned++;
    else if (who === "agent" || who === "human") o[who]++;
    else o.named[who] = (o.named[who] ?? 0) + 1;
  }
  return o;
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
  for (const i of s.stopTheLine) needs.push({ says: `Stop the line: ${i.id} ${cut(i.what, 90)}`, next: `hs register show ${i.id}` });
  for (const a of s.approvals ?? []) {
    const what = `${a.what.slice(0, 3).join(", ")}${a.what.length > 3 ? ` and ${a.what.length - 3} more` : ""}`;
    needs.push({
      says: a.status === "config-refused" ? `Approve or refuse ${a.ref}: it loosens the landing gate${what ? ` (${what})` : ""}, refused ${ago(a.at, s.now)} in ${a.landing}` : `Approve or refuse ${a.ref}: it deletes files trunk touched lately${what ? ` (${what})` : ""}, refused ${ago(a.at, s.now)} in ${a.landing}`,
      next: `hs land ${a.ref} --dry-run`,
    });
  }
  const words = (s.providers ?? "").split("; ").filter(Boolean);
  for (const w of words.filter((w) => w.includes("the last attempt failed"))) needs.push({ says: cut(w, 140), next: "hs verify" });
  for (const d of s.decisions.slice(0, DECISIONS_SHOWN)) needs.push({ says: `Decide ${d.id}: ${cut(d.what, 90)}${d.holds ? ` (holds ${d.holds} item${d.holds === 1 ? "" : "s"} back)` : ""}`, next: `hs decide ${/^[\w-]+$/.test(d.id) ? `--grep ${d.id}` : ""}`.trim() });
  const more = s.decisions.length - DECISIONS_SHOWN;
  if (more > 0) needs.push({ says: `${more} more question${more === 1 ? " needs" : "s need"} a ruling`, next: "hs decide" });
  for (const f of s.constraints)
    if (f.verdict === "warn" && (f.check === "initiatives" || f.check === "review")) needs.push({ says: f.says, ...(f.next ? { next: f.next } : {}) });

  if (!v) watching.push({ says: "Nothing has checked this repository yet", next: "hs verify" });
  else if (v.behind_head) watching.push({ says: `The newest change is not checked yet (last check ${v.status} at ${v.revision}, ${ago(v.at, s.now)})`, next: "hs verify" });
  for (const w of words.filter((w) => !w.includes("the last attempt failed"))) watching.push({ says: cut(w, 140), next: "hs verify" });
  for (const f of s.constraints) if ((f.verdict === "warn" || f.verdict === "info") && (f.check === "intake" || f.check === "lanes")) watching.push({ says: f.says, ...(f.next ? { next: f.next } : {}) });
  const ready = (s.ready ?? []).map((r): Entry => ({ says: `${r.id} ${cut(r.what, 90)} (${[...r.reasons, r.owner ? `owner ${r.owner}` : "no owner"].join(", ")})`, next: `hs register show ${r.id}` }));
  const landed = (s.landed ?? []).slice(0, LANDED_SHOWN).map((l): Entry => ({ says: `${l.refs.join(" ")} ${ago(l.at, s.now)}${l.closed.length ? `: closed ${l.closed.slice(0, 6).join(" ")}${l.closed.length > 6 ? ` and ${l.closed.length - 6} more` : ""}` : ""}` }));
  const beyond = (s.landed ?? []).length - LANDED_SHOWN;
  if (landed.length) landed[landed.length - 1]!.next = "hs landing history --days 1";
  if (beyond > 0) landed.at(-1)!.says += ` (and ${beyond} earlier)`;
  return { needs, ...(ready.length ? { ready } : {}), ...(s.owners ? { owners: s.owners } : {}), ...(landed.length ? { landed } : {}), watching };
}

/** The feed for a person: what needs them first, then what is ready and what moved. A part with nothing in it is left out, and so is what is as it should be. */
export function attentionFrame(a: Attention, about: string): Frame {
  const b = a.briefing;
  const line = (e: Entry) => `${clause(e.says, 96)}${e.next ? `  → ${e.next}` : ""}`;
  const n = a.needs.length;
  const aspects: Aspect[] = [];
  const add = (name: string, value: string | string[] | false | undefined, lines: string[] = []) => value && value.length && aspects.push({ name, value, lines });
  if (n) add("needs", line(a.needs[0]!), listed(a.needs.slice(1), line, "attention needs", { most: 4 }));
  // What the needs already say first is not said again.
  if (b && b.next.rule !== "stop-the-line" && b.next.rule !== "quiet") add("next", `${clause(b.next.says, 96)}${b.next.command ? `  → ${b.next.command}` : ""}`);
  if (b && b.trunk.state === "red") add("trunk", b.trunk.line);
  const lanes = b?.lanes.length ? count(b.lanes.map((l) => l.state)) : [];
  if (lanes.length) add("lanes", lanes);
  const queue = Object.entries(b?.queue.counts ?? {}).map(([k, c]) => `${c} ${k}`);
  if (b && (queue.length || b.queue.faults || b.queue.lease)) add("queue", [...queue, ...(b.queue.lease ? [`lease ${b.queue.lease.line}`] : []), ...(b.queue.faults ? [`${b.queue.faults} fault(s)`] : [])]);
  // What stops the line is said once, above.
  const ready = (a.ready ?? []).filter((r) => !a.needs.some((x) => x.next === r.next));
  if (ready.length) add("ready", clause(ready[0]!.says, 96), ready.slice(1).map((r) => clause(r.says, 96)));
  if (a.landed?.length) add("landed", clause(a.landed[0]!.says, 96), a.landed.slice(1).map((l) => clause(l.says, 96)));
  if (a.watching.length) add("watching", line(a.watching[0]!), a.watching.slice(1).map(line));
  return { name: "ATTENTION", about: `${n ? `${n} ${n === 1 ? "thing needs" : "things need"} you` : "nothing needs you"}  ${about}`, aspects };
}

const count = (all: string[]) => Object.entries(all.reduce<Record<string, number>>((n, x) => ({ ...n, [x]: (n[x] ?? 0) + 1 }), {})).map(([k, c]) => `${c} ${k}`);

/** Whose the open work is (hs attention owners). */
export function ownersLine(o: Owners): string {
  const named = Object.entries(o.named).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const parts = named.slice(0, 5).map(([who, n]) => `${who} ${n}`);
  if (named.length > 5) parts.push(`${named.length - 5} other names ${named.slice(5).reduce((n, [, k]) => n + k, 0)}`);
  if (o.agent) parts.push(`any agent ${o.agent}`);
  if (o.human) parts.push(`any person ${o.human}`);
  if (o.unassigned) parts.push(`no owner ${o.unassigned}`);
  return parts.join(" · ") || "no open work";
}

/** Open P0 work that stops the line: not an initiative, and not held, whether by its own state or its initiative's (NS-427). */
export function stopTheLineOf(items: Item[]): { id: string; what: string }[] {
  const eff = effectiveOf(items);
  return items.filter((i) => i.state !== "closed" && eff.get(i.id)!.state !== "held" && i.kind !== "initiative" && /^P0$/i.test(i.pri)).map((i) => ({ id: i.id, what: i.what }));
}

/** Reads the signals from this clone: stats (checks, decisions), the register, working copies and providers. */
export async function gatherAttention(ctx: import("./execute.ts").RunContext, now = new Date()): Promise<Attention> {
  return (await gather(ctx, now)).feed;
}

/** What NAME has not been told yet (NS-381, changes.ts), from the same reading as the feed. */
export async function gatherChanges(ctx: import("./execute.ts").RunContext, name: string, now = new Date()): Promise<import("./changes.ts").Change[]> {
  const { feed, items, approvals, providers } = await gather(ctx, now);
  const { materialsOf, tell } = await import("./changes.ts");
  const { readQueue } = await import("./landing-queue.ts");
  const mission = await (await import("./news.ts")).missionHead(ctx, items, { keep: false });
  // The plan is cached by its inputs. One that cannot be read leaves the slice unknown; one that names no slice has emptied it.
  const view = ctx.config.plan?.command ? (await (await import("./next-plan.ts")).readPlan(ctx)).view : undefined;
  const slice = view && (view.slice ?? { name: "", members: [] });
  return tell(ctx.root, name, materialsOf({ items, ...(slice ? { slice } : {}), approvals, briefing: feed.briefing!, queue: readQueue(ctx.root).items, ...(providers ? { providers } : {}), ...(mission ? { mission } : {}) }));
}

// NS-773: one look at the repository. git's answers are asked once and the slow ones together; asked one by one, they were 0.41 s of 0.67 s.
const gather = (ctx: import("./execute.ts").RunContext, now: Date) => snapshotScope(() => memoScope(() => look(ctx, now)));

async function look(ctx: import("./execute.ts").RunContext, now: Date) {
  const { stats, gitFacts } = await import("./stats.ts");
  const { programConstraints, limitsOf } = await import("./doctor.ts");
  const { listLanes, worktreesJob } = await import("./lanes.ts");
  const { trunkOf, trunkRefJob } = await import("./git-trunk.ts");
  const { readAtlas } = await import("./facts.ts");
  const { readRegister } = await import("./register.ts");
  // The lanes' questions go in turns (the worktrees, their bases, their counts), beside stats' own; stats then reads what has come.
  const first = () => prefetch(ctx.root, { ...worktreesJob, ...trunkRefJob(trunkOf(ctx.root)) });
  const [, lanes] = await Promise.all([gitFacts(ctx, { now }), first().then(() => listLanes(ctx.root)).catch(() => [])]);
  const s = await stats(ctx, { now });
  const { items, partial } = await readRegister(ctx.root, ctx.config.register);
  const providers = Object.keys(ctx.config.provider ?? {}).length ? (await readAtlas(ctx.root, ctx.config, items)).stale : undefined;
  const verify = s.gates.find((g) => g.capability === "verify");
  const stopTheLine = stopTheLineOf(items);
  const work = s.next.find((n) => n.for !== "human");
  const { landingHistory } = await import("./landing-history.ts");
  const { closedOf } = await import("./land.ts");
  const receipts = await landingHistory(ctx.root, new Date(0)).catch(() => []);
  const day = now.getTime() - 86_400_000;
  // An initiative is not something to do; what holds others back comes first, then the plan's own order.
  const open = items.filter((i) => (i.state === "open" || i.state === "active") && i.kind !== "initiative");
  const pri = (i?: Item) => i?.pri || "P9";
  const holds = (id: string) => s.blockers.find((b) => b.id === id)?.blocks ?? 0;
  // What needs a ruling is hs decide's answer (NS-757); here what holds the most work back comes first.
  const { awaiting } = await import("./decide.ts");
  const questions = await awaiting(ctx.root, ctx.config.register, items, now);
  const byId = new Map(items.map((i) => [i.id, i]));
  const held = (q: (typeof questions)[number]) => Math.max(q.holds.length, holds(q.where));
  questions.sort((a, b) => held(b) - held(a) || pri(byId.get(a.where)).localeCompare(pri(byId.get(b.where))) || a.where.localeCompare(b.where, undefined, { numeric: true }));
  const theirs = questions.map((q) => q.where);
  const approvals = approvalsOf(receipts, (branch) => gitText(ctx.root, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`) || undefined);
  const feed = attention({
    approvals,
    ready: s.next.filter((n) => !theirs.includes(n.id)).slice(0, 3).map((n) => ({ id: n.id, what: n.what, reasons: n.reasons, ...(n.owner ? { owner: n.owner } : {}) })),
    owners: ownersOf(open),
    landed: receipts.filter((r) => r.status === "landed" && new Date(r.at).getTime() >= day).map((r) => ({ id: r.id, at: r.at, refs: r.changes.filter((c) => c.status === "stacked").map((c) => c.lane ?? c.name), closed: closedOf(r) })),
    ...(verify ? { verify } : {}),
    stopTheLine,
    decisions: questions.map((q) => ({ id: q.where, what: byId.get(q.where)?.what ?? q.question, holds: held(q) })),
    constraints: programConstraints(items, s.flow, lanes, limitsOf(ctx.config), now),
    ...(providers ? { providers } : {}),
    ...(partial.length ? { partial } : {}),
    now,
  });
  const { gatherBriefing } = await import("./briefing.ts");
  const briefing = await gatherBriefing(ctx, { stopTheLine, lanes, ...(work ? { work: { id: work.id, what: work.what } } : {}), now });
  return { feed: { ...feed, briefing } as Attention, items, approvals, providers };
}
