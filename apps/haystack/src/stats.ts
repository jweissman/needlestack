// hs stats: what is happening with this project, from what Haystack can read
// cheaply and without running anything: the register and its git history, the
// plan over it, the local receipt ledger, git activity, and — when a Space

import { dayOf } from "./calendar.ts";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { effectiveOf } from "./effective.ts";
import { latest, read as readLedger, type LedgerEntry } from "./ledger.ts";
import { verdictWords } from "./evidence.ts";
import { receiptStale, worktreeDigest } from "./worktree.ts";
import { readings, series, sparkline } from "./measure.ts";
import { transitions, type RegisterEvent } from "./history.ts";
import { pastOf, providedVersions, registerProviders } from "./item-history.ts";
import { plan, type Candidate, type InitiativeView } from "./plan.ts";
import { ownerless } from "./register-item.ts";
import { readRegister, type Item } from "./register.ts";
import { currentSprint, sprintLift } from "./sprint.ts";
import { commitmentsOf, roleOf } from "./facets.ts";
import { headOf, statusPorcelain } from "./head.ts";
import type { RunContext } from "./run-context.ts";
import { branchRows, gitDirOf, memoized } from "./gitmemo.ts";
import { liveItems, queueLine, readQueue } from "./landing-queue.ts";
import { clause, draw, short, type Aspect, type Frame } from "./frame.ts";
import { evidenceHealth, renderEvidenceHealth, type EvidenceHealth } from "./evidence-health.ts";
import { gitText } from "./git.ts";
import { signalRows, type Signal } from "./signal.ts";

/** A requirement a fail-fast gate did not run, why, and what an earlier receipt said of it: shown as prior, never as this run's word (NS-368). */
export interface NotRun {
  rule: string;
  why?: string;
  prior?: { outcome: string; revision: string; at: string };
}

export interface Stats {
  generated_at: string;
  window_days: number;
  project: { name: string; branch: string | null; head: string | null; dirty: number; commits_in_window: number };
  register: {
    sources: string[];
    total: number;
    by_state: Record<string, number>;
    by_kind: Record<string, number>;
    open_by_priority: Record<string, number>;
    /** Open items by kind (NS-522): `by_kind` counts every item ever, closed ones included. */
    open_by_kind: Record<string, number>;
    /** Open items by role (NS-302): observations, candidates, commitments. */
    open_by_role: Record<string, number>;
    /** Open items that nobody has, of any priority. */
    unowned: number;
    faults: string[];
    /** Sources committed once and unreadable now (NS-421, NS-430): the counts above are partial and an absence is unknown. Absent when whole. */
    partial?: { source: string; why: string; restore: string }[];
    /** Lists of work that are there and hs cannot read, each with what to do; looked for where there is no item at all (NS-1163). */
    not_read?: string[];
  };
  flow: {
    opened: RegisterEvent[];
    closed: RegisterEvent[];
    reopened: RegisterEvent[];
    median_open_age_days: number | null;
    /** The median's item pre-existed the history window and carries no date: its age is a lower bound (NS-428). */
    median_open_age_at_least: boolean;
    /** `at_least`: the item was already there when the history window began; it is at least this old. */
    oldest_open: { id: string; what: string; age_days: number; at_least?: boolean }[];
    /** Days since the item's last material change (an edit, a state change or a closing-reason edit). */
    stale_open: { id: string; what: string; days_since_change: number; at_least?: boolean }[];
    /** Open items with no date and no git history (a provider's, without dates): their age is unknown, never 0d. */
    unknown_age: number;
    /** Sources whose openings and closings git cannot see (provider:NAME): flow over them is unknown, not zero. */
    unseen_sources: string[];
  };
  initiatives: InitiativeView[];
  blockers: { id: string; what: string; owner: string; pri: string; blocks: number; state: string }[];
  decisions: { waiting: number; unblock: number; ids: string[] };
  next: { id: string; what: string; for: string; owner?: string; reasons: string[] }[];
  gates: { capability: string; status: string; at: string; revision: string; behind_head: boolean; /** NS-429: the worktree's inputs differ from the receipt's, so it speaks for its revision only and the current verdict is unknown. */ inputs_changed?: boolean; current?: "unknown"; detail: string[]; outcome?: string; reused?: number; counts?: { holds: number; fails: number; unknown: number; notRun: number }; notRun?: NotRun[] }[];
  ratchets: { name: string; reading?: number; baseline?: number; compare?: string; status?: string; at?: string; values?: number[]; provider?: string; file?: string; line?: number }[];
  measures: { name: string; unit?: string; value?: number; trend: string; first?: number; revisions: number; values: number[] }[];
  /** The last accepted provider snapshot (facts.ts), and whether it is behind HEAD. */
  snapshot?: { revision: string; tool: string; by: string; accepted: string; behind_head: boolean; items: number; pins: number; capabilities: number };
  /** Open work items after each change to the register, oldest first. */
  open_series: { at: string; value: number }[];
  recent: { commits: { sha: string; at: string; subject: string }[]; register: RegisterEvent[] };
  /** Raw notes not yet triaged into the register. */
  notes: { untriaged: number; oldest: string | null };
  /** The identity census's one line, when IDs are not in it yet (NS-404). */
  census?: string;
  /** Lanes with commits ahead of trunk, not landed and whose item is not closed (NS-522): work in flight. */
  lanes: { in_flight: { id: string; item?: string; ahead: number }[]; /** Branches ahead of trunk that no lane or queue entry owns (NS-589): hs land BRANCH --dry-run. */ unlanded?: { branch: string; ahead: number }[]; /** Trunk's commits its upstream lacks (NS-617): git push. */ unpushed?: { trunk: string; ahead: number; upstream: string } };
  /** What the landing queue holds, as counts and the entries that need a person (NS-522). */
  queue: { landing: number; queued: number; blocked: string[] };
  /** The landing queue in a line ("2 queued · 1 held"), present only when something waits or the log has a fault (NS-362). */
  landing?: string;
  /** NS-212: what the claims lean on and where proof is missing; every count has its rows (evidence-health.ts). */
  evidence: EvidenceHealth;
}

/** When the atlas or register cannot be read, the section says nothing rather than failing the report (lint says why). */
const emptyEvidence = (): EvidenceHealth => ({
  schema: 1,
  fragile: { count: 0, rows: [] },
  gone: { count: 0, rows: [] },
  unproven: { count: 0, rows: [] },
  shallow: { count: 0, rows: [] },
  unowned: { count: 0, rows: [] },
  age: { last_verify: null, last_receipt: null, pins: 0, provided: 0, unrecorded: { count: 0, rows: [] } },
});

const DAY = 86_400_000;
const days = (from: string, to: Date) => Math.max(0, Math.floor((to.getTime() - Date.parse(from)) / DAY));

function count<T>(xs: T[], key: (x: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) out[key(x)] = (out[key(x)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]));
}

const git = (root: string, ...args: string[]) => gitText(root, ...args) ?? null;

/** The checked-out branch, read from HEAD (no process); null when HEAD is detached. */
function branchOf(root: string): string | null {
  const dir = gitDirOf(root);
  try {
    return dir ? (/^ref: refs\/heads\/(.+)$/m.exec(readFileSync(`${dir}/HEAD`, "utf8"))?.[1] ?? null) : null;
  } catch {
    return null;
  }
}

function landingOf(root: string): { landing?: string } {
  try {
    const line = queueLine(readQueue(root));
    return line ? { landing: line } : {};
  } catch {
    return {};
  }
}

/** Lanes in flight: ahead of trunk, not landed at their tip, their item not closed. One process for the worktree lanes (NS-522). */
async function lanesOf(ctx: RunContext, stateOf: (id: string) => string | undefined): Promise<Stats["lanes"]> {
  const none = { in_flight: [] };
  try {
    const { readLanes } = await import("./lanes.ts");
    const lanes = await readLanes(ctx.root);
    if (!lanes.length) return none;
    const trunk = ctx.config.land?.trunk ?? "main";
    const rows = branchRows(ctx.root, trunk);
    if (rows === null) return none;
    const by = new Map(rows.map((r) => [r.name, { sha: r.sha, ahead: r.ahead }] as const));
    const in_flight: Stats["lanes"]["in_flight"] = [];
    for (const l of lanes) {
      if (!existsSync(l.path) || (l.item && stateOf(l.item) === "closed")) continue;
      let sha: string | undefined;
      let ahead: number;
      if (l.kind === "clone") {
        ahead = memoized(l.path, `ahead\0${l.base}`, () => Number(git(l.path, "rev-list", "--count", `${l.base}..HEAD`) ?? 0)); // NS-773
      } else {
        const b = by.get(l.branch);
        sha = b?.sha;
        ahead = b?.ahead ?? 0;
      }
      if (l.landed && sha && l.landed.tip === sha) continue;
      if (ahead > 0) in_flight.push({ id: l.id, ...(l.item ? { item: l.item } : {}), ahead });
    }
    return { in_flight };
  } catch {
    return none;
  }
}

function queueOf(root: string): Stats["queue"] {
  try {
    const q = readQueue(root);
    const n = (...states: string[]) => q.items.filter((i) => states.includes(i.state)).length;
    // A failure a later entry superseded is history, not a block (NS-523).
    return { landing: n("gating", "landing", "waiting-for-ci"), queued: n("queued"), blocked: liveItems(q).filter((i) => ["held", "failed", "remote-red", "unpublished"].includes(i.state)).map((i) => i.id) };
  } catch {
    return { landing: 0, queued: 0, blocked: [] };
  }
}

/** The register items whose lane is in the landing queue now (queued, gating, landing, waiting for CI): they are on their way, not next (NS-523). */
export async function itemsInQueue(root: string): Promise<Set<string>> {
  const out = new Set<string>();
  try {
    const q = readQueue(root);
    const live = q.items.filter((i) => ["queued", "gating", "landing", "waiting-for-ci"].includes(i.state));
    if (!live.length) return out;
    const lanes = await (await import("./lanes.ts")).readLanes(root);
    for (const i of live)
      for (const r of i.refs) {
        const lane = lanes.find((l) => l.id === r.name || l.item === r.name || l.branch === r.name);
        if (lane?.item) out.add(lane.item);
        out.add(r.name); // a ref that names the item itself
      }
  } catch {}
  return out;
}

/**
 * The register's ranked next candidates, nothing else (NS-531): what `hs next` prints from the stats `next` list without
 * reading the register's git history, the receipts, the lanes or the measures that the full stats read.
 */
export async function nextWork(ctx: RunContext, items: Item[], now = new Date()): Promise<Stats["next"]> {
  const p = plan(items, undefined, sprintLift(ctx.root, ctx.config, now));
  const queued = await itemsInQueue(ctx.root);
  return p.next.filter((c) => !queued.has(c.item.id)).slice(0, 5).map((c) => ({ id: c.item.id, what: c.item.what, for: c.for, ...(c.item.owner ? { owner: c.item.owner } : {}), reasons: c.reasons }));
}

/** The git processes a stats report needs, started together and kept for the readers that ask (NS-609). */
export async function gitFacts(ctx: RunContext, opts: { windowDays?: number; now: Date }): Promise<void> {
  const { prefetch, statusJob, branchJob } = await import("./gitmemo.ts");
  const { trunkOf } = await import("./lanes.ts");
  const since = new Date(opts.now.getTime() - (opts.windowDays ?? 7) * DAY).toISOString();
  const fmt = "--format=%h%x09%cI%x09%s";
  const trim = (o: string) => o.trim();
  await prefetch(ctx.root, {
    ...statusJob,
    [`log\0${fmt}`]: { args: ["log", "-n8", fmt], parse: trim },
    [`count\0${since}`]: { args: ["rev-list", "--count", `--since=${since}`, "HEAD"], parse: trim },
    ...branchJob(ctx.config.land?.trunk ?? "main"),
    ...branchJob(trunkOf(ctx.root, ctx.config.land?.trunk)),
  });
}

function commitsOf(root: string, since: string): { commits: Stats["recent"]["commits"]; inWindowCount: number } {
  // The newest eight, and how many commits the window holds: rev-list counts without rendering them (NS-596: 43 ms for the one log, 28 for these two).
  const fmt = "--format=%h%x09%cI%x09%s";
  // Asked once, with the status and the branches, by `gitFacts` (NS-609); one process each when nothing asked first.
  const log = (memoized(root, `log\0${fmt}`, () => git(root, "log", "-n8", fmt)) ?? "").split("\n").filter(Boolean);
  const inWindowCount = Number(memoized(root, `count\0${since}`, () => git(root, "rev-list", "--count", `--since=${since}`, "HEAD")) ?? 0);
  const commits = log.map((l) => {
    const [sha, at, subject] = l.split("\t") as [string, string, string];
    return { sha, at, subject };
  });
  // NS-596: the log's newest commit is HEAD, abbreviated as `rev-parse --short` would: seed headOf, so it asks no second process.
  if (commits[0]) memoized(root, "head", () => commits[0]!.sha);
  return { commits, inWindowCount };
}

function blockersOf(p: ReturnType<typeof plan>, byId: Map<string, Item>): Stats["blockers"] {
  const candidates = new Map<string, Candidate>(p.next.map((c) => [c.item.id, c]));
  const blockerCounts = new Map<string, number>();
  for (const b of p.blocked) for (const on of b.on) blockerCounts.set(on, (blockerCounts.get(on) ?? 0) + 1);
  // Count everything transitively held behind an item, not only its direct dependents.
  const blocks = (id: string) => candidates.get(id)?.unblocks.length ?? blockerCounts.get(id) ?? 0;
  const blockers = [...new Set([...p.next.map((c) => c.item.id), ...blockerCounts.keys()])]
    .map((id) => byId.get(id))
    .filter((i): i is Item => !!i && i.state !== "closed")
    .map((i) => ({ id: i.id, what: i.what, owner: i.owner ?? "—", pri: i.pri, blocks: blocks(i.id), state: i.state }))
    .filter((b) => b.blocks > 0)
    .sort((a, b) => b.blocks - a.blocks)
    .slice(0, 6);
  return blockers;
}

/** Each gate's latest receipt, from the ledger. */
function gatesOf(root: string, entries: LedgerEntry[], head: string | null): Stats["gates"] {
  const last = latest(entries);
  // The digest only matters to a gate receipt; with none, nothing asks the worktree anything.
  const inputs = (() => {
    let d: string | undefined;
    return () => (d ??= worktreeDigest(root));
  })();
  const gates = [...last.values()]
    .filter((e) => !e.capability.startsWith("register") && e.origin !== "observation")
    // Its receipt says passed, of nothing: no ratchet or pin is declared, so none was measured (NS-851).
    .filter((e) => !["ratchets", "pins"].includes(e.capability) || !Array.isArray(e.digest[e.capability]) || (e.digest[e.capability] as unknown[]).length > 0)
    .sort((a, b) => b.finished_at.localeCompare(a.finished_at))
    .map((e) => ({
      capability: e.capability,
      status: e.status,
      at: e.finished_at,
      revision: e.revision,
      behind_head: !!head && !e.revision.startsWith(head),
      ...(receiptStale(e, inputs()) ? { inputs_changed: true, current: "unknown" as const } : {}),
      detail: [...((e.digest.failures as string[]) ?? []), ...((e.digest.result as string[]) ?? []), ...(e.digest.reason ? [String(e.digest.reason)] : [])].slice(0, 3),
      // The envelope's word (NS-296): a gate that could not run is unknown, not failed.
      ...(evidenceOf(e) ? { outcome: evidenceOf(e)!.outcome, reused: evidenceOf(e)!.reused } : {}),
      ...notRunOf(e, entries),
    }));
  return gates;
}

/** Each ratchet as last measured, declared ones first and then what providers supply. */
async function ratchetsOf(ctx: RunContext, entries: LedgerEntry[]): Promise<Stats["ratchets"]> {
  // The newest receipt that measured this one: a look that started no suite says nothing of it (NS-836).
  type Kept = { name: string; reading?: number; baseline?: number; status?: string; stale?: true };
  const judged = [...entries].reverse().filter((e) => Array.isArray(e.digest.ratchets));
  const lastOf = (name: string) => {
    for (const e of judged) for (const x of e.digest.ratchets as Kept[]) if (x.name === name && !x.stale) return { ...x, at: e.finished_at };
    return undefined;
  };
  const ratchets: Stats["ratchets"] = Object.entries(ctx.config.ratchet ?? {}).map(([name, r]) => {
    const seen = lastOf(name);
    let baseline = seen?.baseline;
    if (baseline === undefined && r.baseline && existsSync(`${ctx.root}/${r.baseline}`)) {
      try {
        baseline = (JSON.parse(readFileSync(`${ctx.root}/${r.baseline}`, "utf8")) as { value?: number }).value;
      } catch {}
    }
    return { name, reading: seen?.reading, baseline, compare: r.compare ?? "nonincreasing", status: seen?.status, at: seen?.at };
  });

  // Numeric ratchets providers supply (NS-333), from each provider's last accepted result (reading runs nothing).
  const { lastProvided } = await import("./providers.ts");
  await (await import("./providers.ts")).freshenProvided(ctx.root, ctx.config);
  const { judge } = await import("./ratchet-verdict.ts");
  for (const r of lastProvided(ctx.root, ctx.config)) {
    for (const x of r.ratchets ?? []) {
      const compare = x.direction === "lower" ? "nonincreasing" : "nondecreasing";
      ratchets.push({ name: `${r.provider}/${x.name}`, reading: x.value, baseline: x.held, compare, status: judge(compare, x.value, x.held), at: r.at, provider: r.provider, file: x.file, line: x.line });
    }
    for (const n of Object.keys(r.ratchetErrors ?? {})) ratchets.push({ name: `${r.provider}/${n}`, compare: "", status: "error", at: r.at, provider: r.provider });
  }
  return ratchets;
}

/** The measures and their histories; a ratchet takes its newer reading from its history too. */
function measuresOf(ctx: RunContext, ratchets: Stats["ratchets"]): Stats["measures"] {
  const measures = Object.entries(ctx.config.measure ?? {}).map(([name, m]) => {
    const s = series(readings(ctx.root, { kind: "measure", name }));
    return { name, unit: m.unit, value: s.at(-1)?.value, trend: sparkline(s.map((x) => x.value)), first: s[0]?.value, revisions: s.length, values: s.map((x) => x.value) };
  });
  // Prefer the reading history for ratchets too: it is newer than any one receipt.
  for (const r of ratchets) {
    const s = series(readings(ctx.root, { kind: "ratchet", name: r.name }));
    if (!r.provider && s.length && (!r.at || s.at(-1)!.at > r.at)) Object.assign(r, { reading: s.at(-1)!.value, at: s.at(-1)!.at, status: undefined });
    (r as { values?: number[] }).values = s.map((x) => x.value);
  }
  return measures;
}

async function snapshotOf(ctx: RunContext, head: string | null): Promise<Stats["snapshot"]> {
  const accepted = ctx.config.provider ? (await import("./facts.ts")).acceptedSnapshot(ctx.root) : undefined;
  return accepted && {
    revision: accepted.revision,
    tool: accepted.tool,
    by: accepted.by,
    accepted: accepted.accepted,
    behind_head: !!head && !accepted.revision.startsWith(head),
    items: accepted.providers.reduce((k, p) => k + p.items, 0),
    pins: accepted.providers.reduce((k, p) => k + p.pins, 0),
    capabilities: accepted.providers.reduce((k, p) => k + p.capabilities, 0),
  };
}

function registerOf(ctx: RunContext, work: Item[], open: Item[], stateOf: (i: Item) => string, commitments: ReturnType<typeof commitmentsOf>, { faults, partial }: Awaited<ReturnType<typeof readRegister>>): Stats["register"] {
  return {
    sources: ctx.config.register?.sources ?? [],
    total: work.length,
    unowned: open.filter(ownerless).length,
    by_state: count(work, (i) => stateOf(i) || "unset"),
    by_kind: count(work, (i) => i.kind),
    open_by_kind: count(open, (i) => i.kind),
    // NS-468: a priority hs cannot read (a shifted cell, prose) is counted as unreadable, not as a priority of its own.
    open_by_priority: count(open, (i) => (!i.pri ? "none" : /^P[0-9]$/.test(i.pri.trim()) ? i.pri.trim() : "unreadable (hs lint)")),
    open_by_role: count(open, (i) => roleOf(i, commitments) ?? "none"),
    faults,
    ...(partial.length ? { partial } : {}),
  };
}

async function listsLeftOut(root: string, items: readonly Item[]): Promise<{ not_read?: string[] }> {
  const lists = items.length ? [] : await (await import("./init-find.ts")).listsNotRead(root);
  return lists.length ? { not_read: lists } : {};
}

/** What opened, closed and reopened in the window, and how old and how stale the open work is. */
function flowOf(ctx: RunContext, open: Item[], versions: Awaited<ReturnType<typeof pastOf>>, { events, items: history }: ReturnType<typeof transitions>, since: string, now: Date): Stats["flow"] {
  // Flow is about work; initiatives are the frame it moves in.
  // Only transitions the window observed count: rows already there at its edge were not opened by it (NS-428).
  const inWindow = events.filter((e) => Date.parse(e.at) >= Date.parse(since) && e.kind !== "initiative");
  // How long an item has been open: the date the register writes in its state cell ("open (2026-11-02)"), when it
  // writes one, else when the item first appeared in git; the earlier of the two.
  // An item with neither has no known age (NS-318): a provider's item without a date is unknown, never "0d".
  const openedOf = (i: Item) => [i.since, history.get(i.id)?.firstSeen].filter((d): d is string => !!d).sort()[0];
  const aged = open.filter((i) => openedOf(i));
  // An item that pre-existed the history window is at least as old as the window's first version, unless its own date is earlier.
  const boundOf = (i: Item) => !!history.get(i.id)?.preexisting && !(i.since && i.since <= history.get(i.id)!.firstSeen);
  const ages = aged.map((i) => ({ age: days(openedOf(i)!, now), bound: boundOf(i) })).sort((a, b) => a.age - b.age);
  const medianOf = ages.length ? ages[Math.floor(ages.length / 2)]! : undefined;
  const median = medianOf ? medianOf.age : null;
  return {
    opened: inWindow.filter((e) => e.change === "created"),
    closed: inWindow.filter((e) => (e.change === "created" || e.change === "state") && e.to === "closed"),
    reopened: inWindow.filter((e) => e.change === "state" && e.from === "closed" && e.to !== "closed"),
    median_open_age_days: median,
    median_open_age_at_least: !!medianOf?.bound,
    oldest_open: aged
      .map((i) => ({ id: i.id, what: i.what, age_days: days(openedOf(i)!, now), ...(boundOf(i) ? { at_least: true } : {}) }))
      .sort((a, b) => b.age_days - a.age_days)
      .slice(0, 3),
    stale_open: open
      .filter((i) => history.get(i.id))
      .map((i) => ({ id: i.id, what: i.what, days_since_change: days(history.get(i.id)!.lastChanged, now), ...(history.get(i.id)!.preexisting && history.get(i.id)!.lastChanged === versions[0]?.at ? { at_least: true } : {}) }))
      .filter((i) => i.days_since_change >= 14)
      .sort((a, b) => b.days_since_change - a.days_since_change)
      .slice(0, 5),
    unknown_age: open.length - aged.length,
    // A provider whose kept versions do not reach back to the window's start: what is counted of its items is part, or none.
    unseen_sources: registerProviders(ctx.config.register).filter((n) => !(Date.parse(providedVersions(ctx.root, n)[0]?.at ?? "") <= Date.parse(since))).map((n) => `provider:${n}`),
  };
}

/** The lanes in flight, with the branches no lane owns and trunk's unpushed commits. */
async function workInFlight(ctx: RunContext, stateOf: (id: string) => string | undefined): Promise<Stats["lanes"]> {
  const l = await lanesOf(ctx, stateOf);
  try {
    const { trunkOf } = await import("./lanes.ts");
    const { unlandedBranches, trunkAhead } = await import("./landing-queue.ts");
    const trunk = trunkOf(ctx.root, ctx.config.land?.trunk);
    const unlanded = await unlandedBranches(ctx.root, trunk);
    const up = trunkAhead(ctx.root, trunk);
    return { ...l, ...(unlanded.length ? { unlanded } : {}), ...(up ? { unpushed: { trunk, ...up } } : {}) };
  } catch {
    return l;
  }
}

async function notesOf(ctx: RunContext): Promise<Stats["notes"]> {
  const { readNotes } = await import("./notes.ts");
  const open = (await readNotes(ctx.root, ctx.config.register ?? {})).filter((n) => !n.triaged);
  return { untriaged: open.length, oldest: open[0]?.at ?? null };
}

export async function stats(ctx: RunContext, opts: { windowDays?: number; now?: Date } = {}): Promise<Stats> {
  const now = opts.now ?? new Date();
  const windowDays = opts.windowDays ?? 7;
  const since = new Date(now.getTime() - windowDays * DAY).toISOString();
  const { commits, inWindowCount } = commitsOf(ctx.root, since);
  const register = await readRegister(ctx.root, ctx.config.register);
  const { items } = register;
  const work = items.filter((i) => i.kind !== "initiative");
  const eff = effectiveOf(items);
  const stateOf = (i: Item) => eff.get(i.id)!.state;
  const open = work.filter((i) => stateOf(i) !== "closed" && stateOf(i) !== "held");
  const commitments = commitmentsOf(items, currentSprint(ctx.root, ctx.config, now)?.streams.flatMap((s) => s.ids));

  // Flow, from the register's git history.
  const versions = await pastOf(ctx.root, ctx.config);
  const moves = transitions(versions);
  // The plan, without any job state (that is needle's).
  const p = plan(items, undefined, sprintLift(ctx.root, ctx.config, now));
  const byId = new Map(items.map((i) => [i.id, i]));
  const blockers = blockersOf(p, byId);
  const queued = await itemsInQueue(ctx.root);
  const decisions = await (await import("./decide.ts")).awaiting(ctx.root, ctx.config.register, items, now);

  // Gates, from the ledger.
  const head = headOf(ctx.root);
  const entries = readLedger(ctx.root);
  const gates = gatesOf(ctx.root, entries, head);
  const ratchets = await ratchetsOf(ctx, entries);
  const measures = measuresOf(ctx, ratchets);
  const snapshot = await snapshotOf(ctx, head);
  return {
    ...(snapshot ? { snapshot } : {}),
    generated_at: now.toISOString(),
    window_days: windowDays,
    project: {
      name: basename(ctx.root),
      branch: branchOf(ctx.root),
      head,
      dirty: statusPorcelain(ctx.root).split("\n").filter(Boolean).length,
      commits_in_window: inWindowCount,
    },
    register: { ...registerOf(ctx, work, open, stateOf, commitments, register), ...(await listsLeftOut(ctx.root, register.items)) },
    flow: flowOf(ctx, open, versions, moves, since, now),
    initiatives: p.initiatives,
    blockers,
    decisions: {
      waiting: decisions.length,
      unblock: new Set(decisions.flatMap((d) => d.holds)).size,
      ids: decisions.map((d) => d.where),
    },
    next: p.next.filter((c) => !queued.has(c.item.id)).slice(0, 5).map((c) => ({ id: c.item.id, what: c.item.what, for: c.for, ...(c.item.owner ? { owner: c.item.owner } : {}), reasons: c.reasons })),
    gates,
    ratchets,
    measures,
    open_series: versions.map((v) => ({ at: v.at, value: v.open })),
    recent: { commits, register: moves.events.filter((e) => e.kind !== "initiative").slice(-8).reverse() },
    notes: await notesOf(ctx),
    lanes: await workInFlight(ctx, (id) => (eff.get(id) ? stateOf(byId.get(id)!) : undefined)),
    queue: queueOf(ctx.root),
    ...landingOf(ctx.root),
    ...(await (async () => {
      const { censusNotice } = await import("./verify.ts");
      const census = await censusNotice(ctx);
      return census ? { census } : {};
    })()),
    evidence: await evidenceHealth(ctx.root, ctx.config).catch(() => emptyEvidence()),
  };
}

// ---------------------------------------------------------------------------
// Human rendering

function ago(iso: string | undefined, now: Date): string {
  if (!iso) return "never";
  const s = Math.round((now.getTime() - Date.parse(iso)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const tally = (r: Record<string, number>) => Object.entries(r).map(([k, v]) => `${k} ${v}`).join(" · ") || "none";
/** "3 active"; lanes with commits ahead of trunk are active work when the register has none marked so (NS-523). */
export function activeOf(s: Stats): string {
  const marked = s.register.by_state.active ?? 0;
  const lanes = s.lanes?.in_flight.length ?? 0;
  return marked || !lanes ? `${marked} active` : `${lanes} active (lanes in flight)`;
}

/** The one thing to do next, in a line: ranked work, else (NS-589) landing work: a failed entry, or a branch ahead of trunk. */
export function nextStep(s: Stats): string | undefined {
  const first = s.next.find((n) => n.owner !== "human") ?? s.next[0]; // a person's step is asked for by hs decide
  if (first) return `${first.id} ${first.what}`;
  if (s.queue.blocked[0]) return `resume or retire ${s.queue.blocked[0]} (hs next)`;
  const unl = s.lanes.unlanded ?? [];
  // The command names every branch, so it is long: hs next says it whole.
  if (unl.length > 1) return `${unl.length} branches ahead of trunk: hs next`;
  return unl[0] && `hs land ${unl[0].branch} --dry-run`;
}

/** A readiness gate's bar (NS-485: bars are for readiness gates only). */

/** What `hs stats SECTION` shows; `all` is every one. */
export const SECTIONS = ["register", "sprint", "gates", "proof", "recent"] as const;
export type Section = (typeof SECTIONS)[number];

/** The first line: where this is. */
export const titleOf = (s: Stats) => {
  const p = s.project;
  return `${p.name} · ${p.branch ?? "no branch"} @ ${p.head ?? "no commits"}${p.dirty ? ` (+${p.dirty} uncommitted)` : ""}`;
};

const markOf = (g: Stats["gates"][number]) => (g.inputs_changed ? "?" : g.status === "passed" ? "✓" : g.status !== "passed" && g.outcome === "unknown" ? "?" : "✗");

/**
 * The summary (NS-485): what a person needs at a glance, nothing more. The readiness gate (a mission's targets) is the
 * one bar; open work by what matters; the last verdicts; the next thing; and where to look deeper.
 */
export function summary(s: Stats, extra: Parameters<typeof summaryFrame>[1] = {}, now = new Date(s.generated_at)): string {
  return draw(summaryFrame(s, extra, now));
}

const openOf = (s: Stats) => s.register.total - (s.register.by_state.closed ?? 0) - (s.register.by_state.held ?? 0);
const urgentOf = (s: Stats) => ["P0", "P1"].filter((k) => s.register.open_by_priority[k]).map((k) => `${s.register.open_by_priority[k]} ${k}`);

/** The mission as another report shows it: how far, and whether what it asks holds. */
export interface Goal { name: string; closed: number; total: number; held: number; targets: number }

export function summaryFrame(s: Stats, extra: { sprint?: string; goal?: Goal; signal?: Signal } = {}, now = new Date(s.generated_at)): Frame {
  const aspects: Aspect[] = extra.signal ? signalRows(extra.signal, now) : [];
  const g = extra.goal;
  if (g) aspects.push({ name: "mission", value: [g.name, ...(g.total ? [`${g.closed} of ${g.total} closed`] : []), ...(g.targets ? [`${g.held} of ${g.targets} targets hold`] : [])] });
  const r = s.register;
  aspects.push({
    name: "work",
    value: [
      `${openOf(s)} open`,
      ...urgentOf(s),
      ...(s.notes.untriaged ? [`${s.notes.untriaged} note${s.notes.untriaged === 1 ? "" : "s"} to triage`] : []),
      ...(r.faults.length ? [`✗ ${r.faults.length} register fault${r.faults.length === 1 ? "" : "s"} (hs lint)`] : []),
      ...(r.partial?.length ? [`? PARTIAL: ${r.partial.map((p) => p.source).join(", ")} unread (hs stats register)`] : []),
    ],
  });
  for (const l of r.not_read ?? []) aspects.push({ name: "not read", value: l });
  // Said only when something is on its way: "none in flight; nothing blocked" is no news.
  const q = s.queue;
  const up = s.lanes.unpushed;
  const landing = [
    s.lanes.in_flight.length && `${s.lanes.in_flight.length} lane${s.lanes.in_flight.length === 1 ? "" : "s"} in flight`,
    q.landing && `${q.landing} landing`,
    q.queued && `${q.queued} queued`,
    q.blocked.length && `${q.blocked.length} blocked (${q.blocked.slice(0, 2).join(", ")}${q.blocked.length > 2 ? ", …" : ""})`,
    up && `${up.trunk} is ${up.ahead} ahead of ${up.upstream}: git push`,
  ].filter((x): x is string => !!x);
  if (landing.length) aspects.push({ name: "landing", value: landing });
  const seen = new Set<string>();
  const gates = s.gates.filter((x) => !seen.has(x.capability) && seen.add(x.capability)).slice(0, 3);
  aspects.push({ name: "gates", value: gates.length ? gates.map((x) => `${markOf(x)} ${x.capability} ${ago(x.at, now)}${x.behind_head ? " (stale)" : ""}`) : "none run yet: hs verify" });
  const next = nextStep(s);
  if (next) aspects.push({ name: "next", value: clause(next, 96) });
  return { name: "STATS", about: `${titleOf(s)}${extra.sprint ? ` · ${extra.sprint}` : ""}`, aspects };
}

/** hs stats --short: what is open, how much of it is urgent, what is in flight, and the next item. */
export const summaryShort = (s: Stats): string =>
  short([`${openOf(s)} open`, ...urgentOf(s)].join(" · "), !!s.lanes.in_flight.length && `${s.lanes.in_flight.length} lane${s.lanes.in_flight.length === 1 ? "" : "s"}`, !!s.queue.blocked.length && `${s.queue.blocked.length} blocked`, s.next[0] && `next ${s.next[0].id}`);

/** One or more sections in full: `hs stats register`, `hs stats all`. */
export function render(s: Stats, now = new Date(s.generated_at), only: readonly Section[] = SECTIONS, opts: { full?: boolean; flow?: string[] } = {}): string {
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  const want = (x: Section) => only.includes(x);
  add(`STATS ${only.length === 1 ? only[0] : "all"}  ${titleOf(s)} · ${s.project.commits_in_window} commit${s.project.commits_in_window === 1 ? "" : "s"} in ${s.window_days}d`, "");
  if (want("register")) {

  const r = s.register;
  const open = r.total - (r.by_state.closed ?? 0) - (r.by_state.held ?? 0);
  const lostWhy = r.partial?.length ? `  · PARTIAL, absence unknown: ${r.partial.map((p) => `${p.source} is ${p.why} (${p.restore})`).join("; ")}` : "";
  add(`REGISTER     ${r.total} work items · ${open} open${activeOf(s).startsWith("0 ") ? "" : ` (${activeOf(s)})`}${r.by_state.held ? ` · ${r.by_state.held} held` : ""} · ${r.by_state.closed ?? 0} closed   (${r.sources.join(", ") || "no sources"})${lostWhy || (r.total ? "" : `  · no items yet: hs register add --id ID --what "…" --apply`)}`);
  add(`  kinds      open ${tally(r.open_by_kind ?? {})} (all time: ${tally(r.by_kind)})`);
  add(`  open by    ${tally(r.open_by_priority)}`);
  if (r.open_by_role) add(`  roles      ${["commitment", "candidate", "observation"].filter((k) => r.open_by_role[k]).map((k) => `${r.open_by_role[k]} ${k === "commitment" ? "committed" : `${k}s`}`).join(" · ")}`);
  const f = s.flow;
  if (!opts.flow) add(`  last ${s.window_days}d    +${f.opened.length} opened · ${f.closed.length} closed${f.reopened.length ? ` · ${f.reopened.length} reopened` : ""} · median open age ${f.median_open_age_days === null ? "—" : `${f.median_open_age_at_least ? "≥" : ""}${f.median_open_age_days}`}d${f.unknown_age ? ` (${f.unknown_age} of unknown age)` : ""}`);
  if (s.snapshot)
    add(`  facts      provided ${s.snapshot.items} items · ${s.snapshot.pins} pins${s.snapshot.capabilities ? ` · ${s.snapshot.capabilities} capabilities` : ""}, accepted by ${s.snapshot.by} at ${s.snapshot.revision.slice(0, 7)}${s.snapshot.behind_head ? " (stale: HEAD has moved)" : ""} · hs ${s.snapshot.tool}`);
  if (!opts.flow && f.unseen_sources?.length) add(`  unseen     flow in ${f.unseen_sources.join(", ")} is unknown, or known in part: hs facts refresh register reads what its items did`);
  if (opts.flow) add(...opts.flow);
  else if (f.oldest_open.length) add(`  oldest     ${f.oldest_open.map((o) => `${o.id} (${o.at_least ? "≥" : ""}${o.age_days}d)`).join(" · ")}`);
  if (f.stale_open.length) add(`  stale      ${f.stale_open.map((o) => `${o.id} (${o.at_least ? "≥" : ""}${o.days_since_change}d unchanged)`).join(" · ")}`);
  if (s.notes.untriaged) add(`  notes      ${s.notes.untriaged} untriaged since ${s.notes.oldest && dayOf(s.notes.oldest)} — haystack notes`);
  if (s.landing) add(`  landing    ${s.landing} — hs landing queue`);
  if (s.census) add(`  census     ${s.census}`);
  for (const fault of r.faults.slice(0, 3)) add(`  ✗ fault    ${fault}`);
  add("");
  }

  if (want("sprint")) {
  if (s.initiatives.length) {
    add("INITIATIVES");
    for (const i of s.initiatives.filter((i) => i.state !== "closed"))
      add(
        `  ${i.id.padEnd(5)} ${`${i.closed}/${i.total}`.padStart(7)}  ${cut(i.what, 58).padEnd(58)} ${
          i.waitingOn.length ? `waits on ${i.waitingOn.join(" ")}` : `${i.ready.length} ready · ${i.blocked.length} blocked`
        }`,
      );
    add("");
  }

  if (s.blockers.length) {
    add("BLOCKERS     what holds the most work behind it");
    for (const b of s.blockers) add(`  ${b.id.padEnd(6)} ${b.owner.padEnd(6)} ${b.pri.padEnd(3)} holds ${String(b.blocks).padStart(2)}  ${cut(b.what, 76)}`);
    if (s.decisions.waiting)
      add(`  → ${s.decisions.waiting} decision${s.decisions.waiting === 1 ? "" : "s"} waiting on a person (${s.decisions.ids.join(" ")}) hold ${s.decisions.unblock} items of work`);
    add("");
  }

  if (s.next.length) {
    add("NEXT BEST");
    // "for agent" only means something where agents take work; elsewhere the owner, as the register names them.
    const agents = s.next.some((n) => n.for === "agent");
    const width = agents ? 9 : Math.max(0, ...s.next.map((n) => (n.owner ?? "").length));
    s.next.forEach((n, k) => add(`  ${k + 1}. ${n.id.padEnd(6)} ${width ? `${(agents ? `for ${n.for}` : (n.owner ?? "")).padEnd(width)} ` : ""}${cut(n.what, 80)}`));
    add("");
  }
  }

  if (want("gates")) {
  add("GATES        last known, from this clone's receipts");
  if (!s.gates.length) add("  nothing recorded yet — run hs verify");
  for (const g of s.gates.slice(0, 8)) {
    const unknown = g.status !== "passed" && g.outcome === "unknown";
    const mark = g.inputs_changed ? "?" : g.status === "passed" ? "✓" : unknown ? "?" : "✗";
    add(`  ${mark} ${g.capability.padEnd(14)} ${(unknown ? "unknown" : g.status).padEnd(9)} ${ago(g.at, now).padEnd(8)} ${g.inputs_changed ? "for" : "at"} ${g.revision}${g.behind_head ? "  (not at HEAD)" : ""}${g.reused ? `  (${g.reused} reused)` : ""}`);
    if (g.inputs_changed) add(`      current: unknown (worktree changed since ${g.revision}); hs verify checks it`);
    if (g.counts) add(`      ${verdictWords({ ...g.counts, unknown: g.counts.unknown + g.counts.notRun }, "")}`);
    for (const r of g.notRun ?? []) add(`      not run: ${r.rule}${r.why ? ` (${r.why})` : ""}${r.prior ? `; prior, not this run: ${r.prior.outcome} at ${r.prior.revision}, ${ago(r.prior.at, now)}` : ""}`);
    if (g.status !== "passed") for (const d of g.detail) add(`      ${cut(d, 100)}`);
  }
  if (s.ratchets.length)
    add(
      `  ratchets   ${s.ratchets
        .map((x) => `${x.name} ${x.reading ?? "?"}${x.compare?.includes("nondecreasing") ? " ≥ " : " ≤ "}${x.baseline ?? "—"}${x.status && x.status !== "held" ? ` (${x.status})` : ""}${x.provider ? ` [${x.provider}]` : ""}`)
        .join(" · ")}`,
    );
  for (const m of s.measures)
    add(`  measure    ${m.name.padEnd(16)} ${String(m.value ?? "—").padStart(7)} ${(m.unit ?? "").padEnd(6)} ${m.trend}${m.revisions > 1 && m.first !== undefined && m.value !== undefined ? `  ${m.value - m.first >= 0 ? "+" : ""}${+(m.value - m.first).toFixed(2)} over ${m.revisions} revisions` : ""}`);
  add("");
  }

  if (want("proof")) add(renderEvidenceHealth(s.evidence, { full: opts.full, now }), "");

  if (want("recent")) {
  add("RECENT");
  for (const c of s.recent.commits.slice(0, 4)) add(`  ${c.sha}  ${ago(c.at, now).padEnd(8)} ${cut(c.subject, 86)}`);
  for (const e of s.recent.register.slice(0, 5))
    add(`  ${e.id.padEnd(7)} ${ago(e.at, now).padEnd(8)} ${e.change === "edited" || e.change === "disposition" ? `${e.change} ${e.fields?.join(", ")}` : `${e.from ?? "new"} → ${e.to}`}  ${cut(e.what, 70)}`);

  }
  return out.join("\n");
}

type Digested = { rule: string; outcome: string; notRun?: boolean; why?: string };
const verdictsOf = (e: { digest: Record<string, unknown> }) => ((e.digest.evidence as { verdicts?: Digested[] } | undefined)?.verdicts ?? []) as Digested[];

/** For a receipt whose gate skipped requirements: the counts, and each skipped one with the newest earlier verdict for it, as prior. */
function notRunOf(e: LedgerEntry, entries: LedgerEntry[]): { counts?: { holds: number; fails: number; unknown: number; notRun: number }; notRun?: NotRun[] } {
  const skipped = verdictsOf(e).filter((v) => v.notRun);
  if (!skipped.length) return {};
  const vs = verdictsOf(e);
  const n = (o: string) => vs.filter((v) => v.outcome === o && !v.notRun).length;
  const before = entries.filter((x) => x.capability === e.capability && x.finished_at < e.finished_at).reverse();
  return {
    counts: { holds: n("holds"), fails: n("fails"), unknown: n("unknown"), notRun: skipped.length },
    notRun: skipped.map((v) => {
      for (const x of before) {
        const old = verdictsOf(x).find((o) => o.rule === v.rule && !o.notRun);
        if (old) return { rule: v.rule, ...(v.why ? { why: v.why } : {}), prior: { outcome: old.outcome, revision: x.revision, at: x.finished_at } };
      }
      return { rule: v.rule, ...(v.why ? { why: v.why } : {}) };
    }),
  };
}

/** A receipt's envelope digest (ledger.ts), when the run kept one. */
function evidenceOf(e: { digest: Record<string, unknown> }): { outcome: string; reused: number } | undefined {
  const d = e.digest.evidence as { outcome?: unknown; reused?: unknown } | undefined;
  return typeof d?.outcome === "string" ? { outcome: d.outcome, reused: typeof d.reused === "number" ? d.reused : 0 } : undefined;
}
