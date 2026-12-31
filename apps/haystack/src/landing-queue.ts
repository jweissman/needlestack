// The landing queue (NS-362): reviewed changes waiting their turn to land, as an append-only log. Not Needle's queue
// of work for an agent: this one holds exact commits. The log lives beside the lanes in <git common dir>/haystack, so
// the main checkout and every linked worktree see one queue. Two kinds of line: an `entry` (what was enqueued, by whom,
// resolved to exact SHAs at that moment) and a `transition` (at, by, from, to, reason). An entry's state is what
// replaying its transitions gives; nothing is rewritten. A line that does not parse, or a transition that does not
// follow from the state before it, is a fault the view reports; it is never dropped quietly.
//
// This module is the state and its verbs. Running the queue is NS-363, a fake remote CI is NS-364.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { gitText } from "./git.ts";
import { landsOn } from "./git-trunk.ts";
import { commonDir, landedTips, readLanes } from "./lane-state.ts";
import { isPure } from "./state.ts";
import { tryLock, unlock } from "./lock.ts";
import { branchRows } from "./gitmemo.ts";

export const STATES = ["queued", "held", "gating", "landing", "waiting-for-ci", "landed", "failed", "remote-red", "unpublished", "retired"] as const;
export type QueueState = (typeof STATES)[number];

/** Where an entry may go next. Held is a pause from any state before landing; remote-red stops the queue until a person acts. */
export const NEXT: Record<QueueState, QueueState[]> = {
  queued: ["held", "gating", "failed", "retired"],
  held: ["queued", "retired"],
  gating: ["landing", "failed", "held", "queued", "landed", "unpublished"],
  landing: ["waiting-for-ci", "landed", "failed", "unpublished"],
  "waiting-for-ci": ["landed", "remote-red", "failed", "unpublished"],
  landed: [],
  failed: ["queued", "retired"],
  "remote-red": ["queued", "retired"],
  /** NS-490: on trunk, but the [land] publish step failed; a person resolves, then resumes (which retries only the publish). */
  unpublished: ["queued", "retired"],
  /** NS-593: a person gave this entry up, with a reason. Terminal; the log keeps it (retiring is never a delete). */
  retired: [],
};

export interface QueueRef {
  /** What was asked for: a lane id, a branch or a SHA. */
  name: string;
  /** The exact commit it named when it was enqueued. */
  sha: string;
  /** How it was understood. */
  kind: "lane" | "ref";
}

export interface QueueEntry {
  kind: "entry";
  id: string;
  at: string;
  by: string;
  refs: QueueRef[];
  /** True when the refs are one ordered batch, stacked and gated together; else each ref is its own entry's only ref. */
  batch: boolean;
  trunk: string;
  /** Declared by the person enqueueing, never inferred from a name (a `mend` may proceed against a red trunk, NS-363). */
  tags: string[];
  /** Why this one, and why in this place. */
  reason?: string;
  /** NS-490: a person approved this entry's config loosening (hs land --accept-config), with why. Absent on older lines. */
  acceptConfig?: { reason: string };
  /** NS-556: the entry may gate only once CI is green on each ref's sha, read through [land] ci_status. */
  needsCi?: boolean;
  /** NS-559: a person named the files this entry deletes that trunk touched recently (hs landing enqueue --allow-reverts), with why. */
  allowReverts?: { reason: string };
}

export interface Publication {
  base: string;
  candidate: string;
  receipt: string;
  remote: string;
  ref: string;
  endpoint: string;
  landed: string[];
  leftOut?: { name: string; why: string }[];
}

/**
 * NS-612: where an entry's landing time went, in milliseconds, recorded on the transitions that end each phase (a transition may carry
 * some of these; an entry's total is the merge of its transitions'). Measured, never estimated; absent when the phase did not happen.
 */
export interface Phases {
  /** Waiting for the machine's heavy slot while gating. */
  slotMs?: number;
  /** Stacking the candidate and preparing its worktree, up to the first gate attempt. */
  candidateMs?: number;
  /** Each gate attempt, in order (a stalled-machine retry (NS-623) and bisect trials are attempts of their own). */
  gateMs?: number[];
  /** Pushing trunk to its upstream. */
  publishMs?: number;
  /** Waiting for CI (trunk before, the entry's own sha, the pushed sha). */
  ciMs?: number;
}

/** The sum of two phase records; gate attempts concatenate. */
export function mergePhases(a: Phases | undefined, b: Phases | undefined): Phases | undefined {
  if (!a || !b) return a ?? b;
  const out: Phases = { ...a };
  for (const k of ["slotMs", "candidateMs", "publishMs", "ciMs"] as const) if (b[k] !== undefined) out[k] = (a[k] ?? 0) + b[k]!;
  if (b.gateMs) out.gateMs = [...(a.gateMs ?? []), ...b.gateMs];
  return out;
}

export interface Transition {
  kind: "transition";
  id: string;
  at: string;
  by: string;
  from: QueueState;
  to: QueueState;
  reason?: string;
  /** NS-566: for a failed entry, the commit trunk was at when it failed; the run gates it again only once trunk is somewhere else. */
  trunkSha?: string;
  publication?: Publication;
  /** NS-612: the time this step took, by phase. */
  phases?: Phases;
}

export interface QueueItem extends QueueEntry {
  state: QueueState;
  /** When it entered that state, and why. */
  since: string;
  why?: string;
  history: Transition[];
  /** NS-612: every phase time recorded on its transitions, merged. */
  phases?: Phases;
  /** NS-958: for a failed entry that is over, the later entry that took its place. */
  replacedBy?: string;
}

export interface Queue {
  items: QueueItem[];
  /** Lines that are not what they should be: reported, never skipped silently. */
  faults: string[];
}

export const queueFile = (root: string) => join(commonDir(root), "haystack", "landing-queue.ndjson");

export const submitter = () => process.env.HAYSTACK_RUNNER ?? `local:${userInfo().username}`;

/** Replays the log. */
export function readQueue(root: string): Queue {
  const queue: Queue = { items: [], faults: [] };
  if (isPure()) return queue;
  let text: string;
  try {
    text = readFileSync(queueFile(root), "utf8");
  } catch {
    return queue; // no log yet, or no repository
  }
  const by = new Map<string, QueueItem>();
  text.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    const at = `landing queue line ${i + 1}`;
    let v: any;
    try {
      v = JSON.parse(line);
    } catch {
      return void queue.faults.push(`${at}: not JSON (truncated or edited by hand): ${line.slice(0, 60)}`);
    }
    if (v?.kind === "entry") {
      const ok = typeof v.id === "string" && typeof v.at === "string" && Array.isArray(v.refs) && v.refs.length > 0 && v.refs.every((r: any) => typeof r?.name === "string" && /^[0-9a-f]{40}$/.test(r?.sha ?? ""));
      if (!ok) return void queue.faults.push(`${at}: an entry without an id, a time, or refs with full SHAs`);
      if (by.has(v.id)) return void queue.faults.push(`${at}: entry ${v.id} appears twice; the first stands`);
      // An older hs wrote HEAD for a trunk that is not called main (NS-1125).
      const item: QueueItem = { ...(v as QueueEntry), trunk: v.trunk === "HEAD" ? landsOn(root) : v.trunk, tags: v.tags ?? [], batch: !!v.batch, state: "queued", since: v.at, history: [] };
      by.set(v.id, item);
      queue.items.push(item);
    } else if (v?.kind === "transition") {
      const item = by.get(v.id);
      if (!item) return void queue.faults.push(`${at}: a transition of ${v.id}, which was never enqueued`);
      if (!STATES.includes(v.from) || !STATES.includes(v.to)) return void queue.faults.push(`${at}: ${v.id} moves ${v.from} → ${v.to}, and one is not a state`);
      if (v.from !== item.state) return void queue.faults.push(`${at}: ${v.id} is ${item.state}, not ${v.from}; this transition is not applied`);
      if (!NEXT[item.state].includes(v.to)) return void queue.faults.push(`${at}: ${v.id} cannot go ${item.state} → ${v.to}; this transition is not applied`);
      item.state = v.to;
      item.since = v.at;
      item.why = v.reason;
      item.history.push(v as Transition);
      if (v.phases && typeof v.phases === "object") item.phases = mergePhases(item.phases, v.phases);
    } else queue.faults.push(`${at}: neither an entry nor a transition`);
  });
  for (const i of queue.items) {
    const later = i.state === "failed" ? replacementOf(queue, i) : undefined;
    if (later) i.replacedBy = later;
  }
  return queue;
}

const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * NS-612: runs `fn` holding the log's lock, so reading the state, validating a transition against it and appending it happen as one
 * step: a hold and a runner's update can no longer both act on one prior state (the second sees the first and is refused). The lock
 * is a file created exclusively beside the log, held for a read and an append only (never across a gate or a network call), and
 * broken as stale when its process is gone or it is over 10 s old.
 */
export function withQueueLock<T>(root: string, fn: () => T): T {
  const path = `${queueFile(root)}.lock`;
  mkdirSync(dirname(path), { recursive: true });
  const until = Date.now() + 15_000;
  for (let t = tryLock(path, 10_000); !t.taken; t = tryLock(path, 10_000)) {
    if (t.broke) continue;
    if (!t.stale && Date.now() > until) throw new Error(`could not take the landing queue lock ${path}: held by pid ${t.pid ?? "?"}; try again, or remove it if that process is gone`);
    sleepSync(5);
  }
  try {
    return fn();
  } finally {
    unlock(path);
  }
}

function append(root: string, ...lines: object[]): void {
  const file = queueFile(root);
  mkdirSync(dirname(file), { recursive: true });
  // A log whose last line was cut short has no newline: start a new line so the next record is not glued to it.
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const cut = before.length > 0 && !before.endsWith("\n");
  appendFileSync(file, (cut ? "\n" : "") + lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
}

/** A lane id (or its register item), else a branch, tag or SHA, as the commit it names now. Nothing is fetched or written. */
export async function resolveRef(root: string, name: string): Promise<QueueRef> {
  const lane = (await readLanes(root)).find((l) => l.id === name || l.item === name);
  if (lane) {
    const sha = gitText(lane.kind === "clone" ? lane.path : root, "rev-parse", "--verify", "--quiet", `refs/heads/${lane.branch}^{commit}`);
    if (!sha) throw new Error(`lane ${name}: its branch ${lane.branch} names no commit`);
    return { name, sha, kind: "lane" };
  }
  const sha = gitText(root, "rev-parse", "--verify", "--quiet", `${name}^{commit}`);
  if (!sha) throw new Error(`${name} is not a lane, a branch or a commit here`);
  return { name, sha, kind: "ref" };
}

export interface EnqueueOptions {
  batch?: boolean;
  tags?: string[];
  reason?: string;
  trunk?: string;
  /** NS-490: the reason a person accepts a config loosening for these entries; refused when empty. */
  acceptConfig?: string;
  needsCi?: boolean;
  /** NS-559: the reason a person lets these entries delete files trunk touched recently; refused when empty. */
  allowReverts?: string;
  apply?: boolean;
  now?: Date;
}

/** Entries this call would add (a dry run adds none): one per ref, or one for all of them with --batch. */
export async function enqueue(root: string, names: string[], opts: EnqueueOptions = {}): Promise<{ entries: QueueEntry[]; applied: boolean }> {
  if (!names.length) throw new Error("usage: hs landing enqueue REF[,REF...] [--batch] [--tag T] [--reason R] [--apply]");
  if (opts.acceptConfig !== undefined && !opts.acceptConfig.trim()) throw new Error("--accept-config needs --reason R: an approval of a config change says why");
  if (opts.allowReverts !== undefined && !opts.allowReverts.trim()) throw new Error("--allow-reverts needs a reason: naming a deletion says why");
  const refs = await Promise.all(names.map((n) => resolveRef(root, n)));
  const known = readQueue(root);
  const at = (opts.now ?? new Date()).toISOString();
  const by = submitter();
  const trunk = landsOn(root, opts.trunk);
  const ids = new Set(known.items.map((i) => i.id));
  const fresh = () => {
    for (;;) {
      const id = `Q-${crypto.randomUUID().slice(0, 6)}`;
      if (!ids.has(id)) return ids.add(id), id;
    }
  };
  const groups = opts.batch ? [refs] : refs.map((r) => [r]);
  const entries = groups.map((g): QueueEntry => ({ kind: "entry", id: fresh(), at, by, refs: g, batch: !!opts.batch && g.length > 1, trunk, tags: [...new Set(opts.tags ?? [])], ...(opts.reason ? { reason: opts.reason } : {}), ...(opts.acceptConfig ? { acceptConfig: { reason: opts.acceptConfig.trim() } } : {}), ...(opts.needsCi ? { needsCi: true } : {}), ...(opts.allowReverts ? { allowReverts: { reason: opts.allowReverts.trim() } } : {}) }));
  if (opts.apply) withQueueLock(root, () => append(root, ...entries));
  return { entries, applied: !!opts.apply };
}

/** Moves one entry to another state, appending the transition; refuses what the state machine does not allow. */
export function transition(root: string, id: string, to: QueueState, opts: { reason?: string; apply?: boolean; now?: Date; trunkSha?: string; publication?: Publication; phases?: Phases }): Transition {
  const make = (): Transition => {
    const q = readQueue(root);
    const item = q.items.find((i) => i.id === id);
    if (!item) throw new Error(`no queue entry ${id}`);
    if (!NEXT[item.state].includes(to)) throw new Error(`${id} is ${item.state}; it cannot go to ${to}`);
    if (to === "held" && !opts.reason?.trim()) throw new Error(`holding ${id} needs a reason (--reason R): a held entry says why it waits`);
    if (to === "retired" && !opts.reason?.trim()) throw new Error(`retiring ${id} needs a reason (--reason R): a retired entry says why it was given up`);
    const t: Transition = { kind: "transition", id, at: (opts.now ?? new Date()).toISOString(), by: submitter(), from: item.state, to, ...(opts.reason ? { reason: opts.reason } : {}), ...(opts.trunkSha ? { trunkSha: opts.trunkSha } : {}), ...(opts.publication ? { publication: opts.publication } : {}), ...(opts.phases && Object.keys(opts.phases).length ? { phases: opts.phases } : {}) };
    if (opts.apply) append(root, t);
    return t;
  };
  // NS-612: applying reads, validates and appends under the log's lock; a dry run only reads.
  return opts.apply ? withQueueLock(root, make) : make();
}

const short = (sha: string) => sha.slice(0, 8);

export function age(iso: string, now: Date): string {
  const s = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
}

/** NS-565: what a failed entry's reason says first: the failing requirement and its first failing test line, else the reason with its command lines dropped. The whole reason stays in --json. */
export function failureHeadline(why: string): string {
  const m = /([A-Za-z0-9_.:-]+: \(fail\) .+?)(?: \[[\d.]+m?s\])?(?:\)(?:;|$)| · |; |$)/.exec(why);
  if (m) return m[1]!;
  const parts = why.split(" · ").filter((p) => !/: \$ /.test(p));
  return (parts.length ? parts : [why]).join(" · ");
}

const secs = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`);

/** NS-612: "slot 0.0s · prepare 12s · gate 1m38s, 1m41s · publish 2.1s · ci 40s": only the phases that happened. */
export function phaseLine(p: Phases): string {
  return [p.slotMs !== undefined && `slot ${secs(p.slotMs)}`, p.candidateMs !== undefined && `prepare ${secs(p.candidateMs)}`, p.gateMs?.length && `gate ${p.gateMs.map(secs).join(", ")}`, p.publishMs !== undefined && `publish ${secs(p.publishMs)}`, p.ciMs !== undefined && `ci ${secs(p.ciMs)}`].filter(Boolean).join(" · ");
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

/** NS-612: the median of each phase over the last `last` entries that have any (a gate's time is the entry's attempts summed). */
export function phaseMedians(q: Queue, last = 20): { n: number; line: string } | undefined {
  const timed = q.items.filter((i) => i.phases).slice(-last);
  if (!timed.length) return undefined;
  const of = (f: (p: Phases) => number | undefined) => timed.map((i) => f(i.phases!)).filter((x): x is number => x !== undefined);
  const m = (xs: number[]) => (xs.length ? median(xs) : undefined);
  const g = m(of((p) => (p.gateMs?.length ? p.gateMs.reduce((a, b) => a + b, 0) : undefined)));
  const line = phaseLine({ slotMs: m(of((p) => p.slotMs)), candidateMs: m(of((p) => p.candidateMs)), gateMs: g === undefined ? undefined : [g], publishMs: m(of((p) => p.publishMs)), ciMs: m(of((p) => p.ciMs)) });
  return { n: timed.length, line };
}

/** The ordered view: enqueue order, one block per entry. Entries that are over (landed, retired, replaced) are counted, shown with --all. */
export function renderQueue(q: Queue, opts: { all?: boolean; brief?: boolean; now?: Date } = {}): string {
  const now = opts.now ?? new Date();
  const shown = opts.all ? q.items : waitingItems(q);
  const out: string[] = [];
  if (!q.items.length && !opts.brief) out.push("landing queue is empty (hs landing enqueue REF --apply)");
  shown.forEach((i, n) => {
    const refs = i.refs.map((r) => `${r.name}@${short(r.sha)}`).join(" → ");
    out.push(`${String(n + 1).padStart(2)}. ${i.id}  ${i.state.padEnd(14)} ${i.batch ? "batch " : ""}${refs}${i.tags.length ? `  [${i.tags.join(", ")}]` : ""}  ${age(i.since, now)} in state, ${age(i.at, now)} old`);
    const failed = i.state === "failed";
    const order = i.reason && (failed ? i.reason.replace(/^(left out of Q-\w+):.*$/s, "$1") : i.reason);
    const why = [i.why && `${i.state}: ${failed ? failureHeadline(i.why) : i.why}`, order && `order: ${order}`, i.acceptConfig && `config accepted: ${i.acceptConfig.reason}`].filter(Boolean);
    if (why.length) out.push(`      ${why.join(" · ")}`);
    if (i.phases) out.push(`      time: ${phaseLine(i.phases)}`);
    const later = failed ? replacementOf(q, i) : undefined;
    if (later) out.push(`      over: ${later} took its place`);
    else if (failed) out.push(`      next: fix it, then hs landing resume ${i.id} --apply; or hs landing retire ${i.id} --reason R --apply to give it up; or enqueue the lane again (a newer entry replaces this one)`);
  });
  const hidden = q.items.length - shown.length;
  if (hidden) out.push(`(${hidden} landed, retired or replaced hidden; --all shows them)`);
  const med = opts.brief ? undefined : phaseMedians(q);
  if (med) out.push(`median over ${med.n} recent entr${med.n === 1 ? "y" : "ies"}: ${med.line} (gate: attempts summed)`);
  for (const f of q.faults) out.push(`✗ fault  ${f}`);
  return out.join("\n");
}

/**
 * The later entry that took a failed one's place on the same trunk (NS-523): one that landed or is queued for the same commits, or
 * the last to name its lane. A batch is replaced only once every one of its lanes is: one that landed says nothing of the rest (NS-958).
 */
export function replacementOf(q: Queue, item: QueueItem): string | undefined {
  if (item.replacedBy) return item.replacedBy;
  const later = q.items.slice(q.items.indexOf(item) + 1).filter((l) => l.trunk === item.trunk);
  const shas = (i: QueueItem) => i.refs.map((r) => r.sha).sort().join(",");
  const same = later.find((l) => ["landed", "queued"].includes(l.state) && shas(l) === shas(item));
  if (same) return same.id;
  const byLane = item.refs.map((r) => later.findLast((l) => l.refs.some((x) => x.name === r.name)));
  return byLane.every(Boolean) ? byLane[byLane.length - 1]!.id : undefined;
}

/** A failed entry that a later one replaced: its failure is history, not something waiting on a person. */
export const superseded = (q: Queue, item: QueueItem): boolean => replacementOf(q, item) !== undefined;

/** The entries that still say something: every one but a failure a later entry superseded. */
export const liveItems = (q: Queue): QueueItem[] => q.items.filter((i) => i.state !== "retired" && (i.state !== "failed" || !superseded(q, i)));

/** The entries that are not over: what every view of the queue shows, counts and offers (NS-958). */
export const waitingItems = (q: Queue): QueueItem[] => liveItems(q).filter((i) => i.state !== "landed");

/** "2 queued · 1 held", for hs stats; undefined when nothing is waiting or faulty. A superseded failure is not counted (NS-523). */
export function queueLine(q: Queue): string | undefined {
  const by: Record<string, number> = {};
  for (const i of waitingItems(q)) by[i.state] = (by[i.state] ?? 0) + 1;
  const parts = Object.entries(by).map(([k, n]) => `${n} ${k}`);
  if (q.faults.length) parts.push(`${q.faults.length} fault${q.faults.length === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" · ") : undefined;
}

/** A branch named under here was put aside on purpose: it is not offered for landing. */
const PARKED = "parked/";

/**
 * NS-589: local branches with commits not on trunk that no lane owns and no live queue entry names: what `hs land BRANCH
 * --dry-run` could show. One `git for-each-ref`, oldest first, ties by name (the order a batch stacks in, and the same everywhere); nothing per branch. Empty when git cannot say.
 */
export async function unlandedBranches(root: string, trunk: string): Promise<{ branch: string; ahead: number }[]> {
  const rows = branchRows(root, trunk);
  if (!rows) return [];
  const taken = new Set((await readLanes(root)).map((l) => l.branch));
  for (const i of waitingItems(readQueue(root))) for (const x of i.refs) taken.add(x.name);
  const landed = await landedTips(root); // at another tip it has new work
  const out: { branch: string; ahead: number }[] = [];
  for (const { name: branch, ahead, sha } of rows) if (branch && branch !== trunk && ahead > 0 && !taken.has(branch) && landed[branch] !== sha && !branch.startsWith(PARKED)) out.push({ branch, ahead });
  return out;
}

/**
 * NS-617: trunk's commits its upstream lacks, with the upstream's name ("origin/main"), from the one `git for-each-ref` the branch listing already makes
 * (the counts come from the refs already fetched: no network). Undefined when trunk has no upstream, is not ahead, or git cannot say.
 */
export function trunkAhead(root: string, trunk: string): { ahead: number; upstream: string } | undefined {
  const row = branchRows(root, trunk)?.find((r) => r.name === trunk);
  return row?.upstream && row.pushable > 0 ? { ahead: row.pushable, upstream: row.upstream } : undefined;
}

/** NS-602: the one step for branches nothing owns: one branch keeps its dry run; two or more are the README's batch (at most 5 named). */
export function shipBranches(unlanded: { branch: string; ahead: number }[]): { command: string; why: string } | undefined {
  const [first] = unlanded;
  if (!first) return undefined;
  if (unlanded.length === 1) return { command: `hs land ${first.branch} --dry-run`, why: `branch ${first.branch} has ${first.ahead} commit${first.ahead === 1 ? "" : "s"} not on trunk: see what landing would do` };
  const names = unlanded.slice(0, 5).map((b) => b.branch).join(",");
  const more = unlanded.length > 5 ? ` and ${unlanded.length - 5} more` : "";
  return { command: `hs landing enqueue ${names} --batch --apply`, why: `${unlanded.length} branches are ahead of trunk${more ? ` (${more.trim()} not named here)` : ""}: queue them, then hs landing run --apply` };
}
