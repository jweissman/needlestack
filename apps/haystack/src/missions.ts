// Missions (docs/design/2026-12-09-ways-of-working.md section 1): status and ETA from evidence, the mission gate,
// and the writes (`new`, `advance`). The register, ids, briefs and lint are in mission-register.ts.
// Status is never typed in: targets are judged by the ordinary gate machinery, scope is read from the register,
// velocity from its history: the weeks of the `weekly-flow` question, asked of the scope alone (NS-756).

import { addDays, dayOf } from "./calendar.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { RunContext } from "./run-context.ts";
import { clause, listed, share, type Aspect, type Frame, type Mark } from "./frame.ts";
import { runGate } from "./gate.ts";
import { notObserved } from "./observation.ts";
import { reader } from "./fact-reports.ts";
import { FLOW_REPORTS } from "./flow-reports.ts";
import { pastOf } from "./item-history.ts";
import { putEvents } from "./item-history.ts";
import { withLock, writeAtomic } from "./lock.ts";
import {
  briefOf, briefPathOf, missionId, missionsOf, MISSION_COLUMNS, NAME, parseBrief, parseMissionId, readAsks, readMissionRegister, REGISTER_INTRO, renderBrief, TABLE_HEADER, rowLine,
  type Brief, type MissionRow, type Missions,
} from "./mission-register.ts";
import type { PlanView } from "./next-plan.ts";
import { openWork } from "./effective.ts";
import { isDefect, isWork } from "./register-item.ts";
import { tables } from "./register-parse.ts";
import type { Item } from "./register.ts";
import { itemPicker } from "./sprint.ts";
import { makeTables } from "./warehouse.ts";
import { mintName } from "../../../packages/postbox/src/names.ts";
import { MISSION_GATES } from "./requirements.ts";

const DAY = 86_400_000;
/** How many weeks of pace are read; a year back for the last closing (NS-756). */
const PACE_WEEKS = 3;
const WEEKS_ASKED = 53;

export type Status = "on track" | "at risk" | "off track" | "unknown";

export interface TargetView {
  requirement: string;
  outcome: "holds" | "fails" | "unknown";
  detail: string[];
}

export interface MissionView {
  id: string;
  name?: string;
  /** Absent for a repository's own brief (NS-572), whose id is only a name. */
  number?: number;
  phase?: string;
  revision?: number;
  state: string;
  started?: string;
  goal?: string;
  brief: string;
  target?: string;
  forced?: { reason: string; from?: string };
  targets: TargetView[];
  /** Targets that hold, of all targets. */
  holding: { held: number; total: number };
  /** Named, shown and not yet judged: epics and initiatives arrive in other items. */
  epics: string[];
  initiatives: string[];
  /** A repository's own brief (NS-572): the newest asks and what became of the items they name, and how many asks there are. */
  asks?: { total: number; recent: AskView[] };
  /** The supported slice of [plan], when the command that reads the mission asked for the plan. */
  slice?: { name: string; total: number; open: number; defects: string[] };
  scope: { selector?: string; total: number; closed: number; open: number; note?: string };
  /** NS-756: what of the scope closed, by week, latest first, and over how many days of the register's history. */
  velocity: { days: number; closed: number; per_week: number[] };
  /** Days to go: at the best week's pace, and at the pace of them all; null when unknown (see eta_why). */
  eta: { min: number; max: number } | null;
  eta_why?: string;
  /** What the ETA is based on, in words. */
  eta_from?: string;
  /** Said, never failed: no target judges the scope, so every target can hold and the goal be missed (NS-756). */
  remark?: string;
  status: Status;
  why: string;
  line: string;
}

export interface AskView { date: string; title: string; path: string; items: number; open: string[] }
/** How many asks a mission shows. */
const ASKS_SHOWN = 5;

export interface MissionReport {
  mission: MissionView | null;
}

/** The work items a mission took on: its brief's `scope` selector or, for a repository's own brief (NS-572), what its asks name. */
function scopeOf(ctx: RunContext, brief: Brief, items: Item[], asks?: { items: string[] }[]): Item[] {
  const work = items.filter(isWork);
  if (brief.scope) return work.filter(itemPicker(brief.scope, ctx.config));
  const asked = new Set(asks?.flatMap((a) => a.items));
  return work.filter((i) => asked.has(i.id));
}

/** A run context with the mission's targets as an ad-hoc gate named `mission` (an own [gate.mission] is replaced while it runs). */
export function withMissionGate(ctx: RunContext, id: string, brief: Brief, targets = brief.targets): RunContext {
  // Copied by its descriptors: `{ ...config }` would read config.support, which looks for the repository's scripts (NS-645).
  const config = Object.defineProperties({} as RunContext["config"], Object.getOwnPropertyDescriptors(ctx.config));
  const mission = { description: `the targets of mission ${id}`, requires: targets };
  MISSION_GATES.add(mission);
  config.gate = { ...ctx.config.gate, mission };
  const inScope = async (items: Item[]) => {
    const dir = missionsOf(ctx.config)?.asks;
    return scopeOf(ctx, brief, items, !brief.scope && dir ? await readAsks(ctx.root, dir, items) : undefined);
  };
  return { ...ctx, config, inScope };
}

export async function readBrief(root: string, m: Missions, row: MissionRow): Promise<{ path: string; brief: Brief }> {
  const path = briefOf(m, row);
  const file = Bun.file(join(root, path));
  if (!path || !(await file.exists())) throw new Error(`mission ${row.id}: brief ${path || "(none)"} does not exist`);
  try {
    return { path, brief: parseBrief(await file.text()) };
  } catch (e) {
    throw new Error(`mission ${row.id}: ${path}: ${(e as Error).message}`);
  }
}

/** The one active mission's row; an error that says so when there is none, or when two are active. */
export async function activeRow(root: string, m: Missions): Promise<MissionRow> {
  const { rows } = await readMissionRegister(root, m);
  const active = rows.filter((r) => r.state === "active");
  if (!active.length) throw new Error(`no active mission: set one row of ${m.register} to active, or hs mission new N --apply and then edit its state`);
  if (active.length > 1) throw new Error(`${active.length} missions are active (${active.map((r) => r.id).join(", ")}); exactly one may be (hs lint says where)`);
  return active[0]!;
}

export function requireMissions(ctx: RunContext): Missions {
  const m = missionsOf(ctx.config);
  if (!m) throw new Error("missions are not configured: add [missions] register = \"docs/missions.md\" and dir = \"docs/missions\" to .haystack");
  return m;
}

/** "3–4 days", "1 day", "5–7 weeks", "unknown". */
export const etaText = (eta: MissionView["eta"]): string => {
  if (!eta) return "unknown";
  const [unit, per] = eta.max < 14 ? ["day", 1] : ["week", 7];
  const [min, max] = [Math.ceil(eta.min / per), Math.ceil(eta.max / per)];
  return min === max ? many(max, unit) : `${min}–${max} ${unit}s`;
};

/** The one line other reports will lead with (NS-434): `mission m22-beta-r3 keen-otter · on track · ETA 3–4 days · 14/31 scope`. */
export const missionLine = (v: Pick<MissionView, "id" | "name" | "status" | "eta" | "scope">): string =>
  `mission ${v.id}${v.name ? ` ${v.name}` : ""} · ${v.status} · ETA ${etaText(v.eta)} · ${v.scope.closed}/${v.scope.total} scope`;

/** The mission in counts, for a report that is brief: its name, how far, and what is known of when. What is unknown is left out. */
export const missionParts = (v: MissionView): string[] => [
  v.name ?? v.id,
  ...(v.scope.total ? [`${v.scope.closed} of ${v.scope.total} closed`] : []),
  ...(v.holding.total ? [`${v.holding.held} of ${v.holding.total} targets hold`] : []),
  ...(v.status !== "unknown" ? [v.status] : []),
  ...(v.eta ? [`ETA ${etaText(v.eta)}`] : []),
];

/** hs mission with no word: the counts, and what does not hold. How each was judged is behind its word (missionFrame). */
export function missionBrief(v: MissionView): Frame {
  const short: TargetView[] = v.targets.filter((t) => t.outcome !== "holds");
  const said = (t: TargetView) => `${t.outcome === "fails" ? "✗" : "?"} ${clause(t.requirement, 60)}`;
  const newest = v.asks?.recent[0];
  const aspects: Aspect[] = [
    ...(v.goal ? [{ name: "goal", value: clause(v.goal, 160) }] : []),
    ...(v.forced ? [{ name: "forced", value: clause(v.forced.reason, 100) }] : []),
    { name: "scope", value: v.scope.total ? share(v.scope.closed, v.scope.total, "closed") : "no items" },
    { name: "targets", value: v.targets.length ? share(v.holding.held, v.holding.total, "hold") : "none listed", lines: listed(short, said, "mission targets", { most: 4 }) },
    ...(v.slice ? [{ name: "slice", value: [clause(v.slice.name, 60), `${v.slice.open} of ${v.slice.total} left`, ...(v.slice.defects.length ? [`${v.slice.defects.length} live defect${v.slice.defects.length === 1 ? "" : "s"}`] : [])] }] : []),
    ...(v.asks ? [{ name: "asks", value: [`${v.asks.total}`, ...(newest ? [`newest: ${clause(newest.title, 80)}`] : [])] }] : []),
    ...(v.eta || v.status !== "unknown" ? [{ name: "eta", value: [etaText(v.eta), ...(v.status !== "unknown" ? [v.status] : [])] }] : []),
  ];
  return { name: "MISSION", about: [v.name ?? v.id, ...(v.name ? [v.id] : []), v.started ? `${v.state} since ${v.started}` : v.state, ...(v.target ? [`due ${v.target}`] : [])].join(" · "), aspects };
}

/** One week of the scope's history, as `weekly-flow` counts it (flow-reports.ts). */
export interface PaceWeek { closed: number; days: number }

const many = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/**
 * Pure. NS-756: the pace at which scope items closed, by the week, latest first: sprints here last hours, so closings per sprint left the ETA
 * unknown in a week of hundreds. The weeks counted go back to the oldest of the last three that closed one, or to the latest that did;
 * a quiet week after it counts. The ETA is what is left over that pace (max), or over the best week's (min). Unknown only where nothing of
 * the scope was seen to close.
 */
export function pace(o: { remaining: number; weeks: PaceWeek[] }): { velocity: MissionView["velocity"]; eta: MissionView["eta"]; why?: string } {
  const known = o.weeks.filter((w) => w.days > 0);
  const recent = known.slice(0, PACE_WEEKS).findLastIndex((w) => w.closed > 0);
  const at = recent >= 0 ? recent : known.findIndex((w) => w.closed > 0);
  const used = known.slice(0, at >= 0 ? at + 1 : PACE_WEEKS);
  const velocity = { days: used.reduce((n, w) => n + w.days, 0), closed: used.reduce((n, w) => n + w.closed, 0), per_week: used.map((w) => w.closed) };
  if (o.remaining === 0) return { velocity, eta: { min: 0, max: 0 } };
  if (at < 0) return { velocity, eta: null, why: known.length ? "nothing of the scope was seen to close" : "the register has no history here to date a closing by" };
  const best = Math.max(...used.filter((w) => w.closed > 0).map((w) => w.closed / w.days));
  return { velocity, eta: { min: Math.ceil(o.remaining / best), max: Math.ceil((o.remaining * velocity.days) / velocity.closed) } };
}

/**
 * The scope's weeks, asked of the register's history. The question is put to tables made here from git, not to the warehouse on disk: a mission
 * is read where hs may keep nothing (--pure, the kernel), and reads the same there.
 */
async function weeksOf(ctx: RunContext, items: Item[], ids: string[]): Promise<PaceWeek[]> {
  const versions = await pastOf(ctx.root, ctx.config);
  const from = reader(":memory:", (db) => {
    makeTables(db);
    // What is open now, of which the question counts back: the columns it reads of `item`.
    db.run("create temp table item (id text, state text, kind text)");
    const put = db.prepare("insert into temp.item values (?, ?, ?)");
    for (const i of items) put.run(i.id, i.state, i.kind);
    putEvents(db, "git", versions);
  });
  try {
    return from.ask(FLOW_REPORTS["weekly-flow"]!.sql, { weeks: WEEKS_ASKED, ids: JSON.stringify(ids) }).rows.map((r) => ({ closed: Number(r.closed ?? 0), days: Number(r.days ?? 0) }));
  } finally {
    from.close();
  }
}

/**
 * Pure. on track: the ETA's upper end is within the target; at risk: the range straddles it; off track: even the
 * lower end is past it. unknown: no target, or no ETA. A target that regressed this sprint would also be off track;
 * that is not judged here, because reading it needs the previous sprint's gate result, which hs does not keep.
 */
export function judge(eta: MissionView["eta"], target: string | undefined, now: Date): { status: Status; why: string } {
  if (!target) return { status: "unknown", why: "the brief names no target date" };
  if (!eta) return { status: "unknown", why: "there is no ETA to compare with the target" };
  const end = Date.parse(`${target}T23:59:59Z`);
  if (Number.isNaN(end)) return { status: "unknown", why: `target "${target}" is not a date (YYYY-MM-DD)` };
  const by = (days: number) => addDays(dayOf(now), days);
  if (now.getTime() + eta.max * DAY <= end) return { status: "on track", why: `the ETA's upper end (${by(eta.max)}) is within the target ${target}` };
  if (now.getTime() + eta.min * DAY > end) return { status: "off track", why: `even the ETA's lower end (${by(eta.min)}) is past the target ${target}` };
  return { status: "at risk", why: `the ETA range ${by(eta.min)} to ${by(eta.max)} straddles the target ${target}` };
}

/**
 * NS-835: the one judgement of a mission's targets, so that every command gives the same count. It is a read (NS-605): what can be judged by looking
 * is judged now (register, lint, boundaries), and the rest by what is recorded. Where that says unknown, the verdict that verify or the mission gate
 * left at this revision and these inputs stands in. It keeps nothing, so asking does not change the next answer.
 */
async function targetsOf(ctx: RunContext, row: MissionRow, brief: Brief): Promise<TargetView[]> {
  if (!brief.targets.length) return [];
  const judged = (await runGate({ ...withMissionGate(ctx, row.id, brief), run: false }, "mission", { keep: false })).requirements;
  const { keptEvidence } = await import("./facts.ts");
  const { revisionNow } = await import("./head.ts");
  const { worktreeDigest, inputsChanged } = await import("./worktree.ts");
  const revision = revisionNow(ctx.root);
  const recorded = ["verify", "gate:mission"]
    .map((n) => keptEvidence(ctx.root, n))
    .filter((e): e is NonNullable<typeof e> => !!e && e.revision === revision && (!revision.endsWith("+dirty") || (e.inputs !== undefined && !inputsChanged(e.inputs, worktreeDigest(ctx.root)))))
    .sort((a, b) => b.created.localeCompare(a.created))
    .flatMap((e) => e.verdicts);
  return judged.map((r): TargetView => {
    const { outcome } = r;
    if (outcome !== "unknown") return { requirement: r.requirement, outcome, detail: r.detail };
    const t = r.requirement.trim();
    const v = recorded.find((x) => x.rule.trim() === t && x.outcome !== "unknown");
    if (v) return { requirement: r.requirement, outcome: v.outcome, detail: v.explanation };
    // A task's own run leaves no verdict a read finds here; the mission gate does.
    return { requirement: r.requirement, outcome, detail: t.startsWith("repo:") ? [notObserved(`\`${t}\``, "hs gate mission")] : r.detail };
  });
}

/** A target that is a rule over the register's rows: its failing lines begin with the items' ids. */
const staticTarget = (req: string): boolean => req.trim().startsWith("register:");

/** One mission as it stands: its brief, its targets judged by the gate machinery, scope, velocity, ETA and status. */
export async function missionView(ctx: RunContext, items: Item[], row: MissionRow, o: { now?: Date; /** The [plan] view (NS-531), which only a command that may run it passes. */ plan?: PlanView } = {}): Promise<MissionView> {
  const m = requireMissions(ctx);
  const now = o.now ?? new Date();
  const { path, brief } = await readBrief(ctx.root, m, row);
  const id = parseMissionId(row.id);
  if (!id && !m.brief) throw new Error(`${row.id} is not a mission id (m<N>-<phase>-r<k>)`);

  const targets = await targetsOf(ctx, row, brief);

  // Scope: epics will select it; until they exist, `scope` in the front matter is a selector in the --where language.
  let scope: MissionView["scope"] = { total: 0, closed: 0, open: 0 };
  const asks = m.asks ? await readAsks(ctx.root, m.asks, items) : undefined;
  const inScope = scopeOf(ctx, brief, items, asks);
  // Open is as every report counts it, so a held item is not; it is still left to do, which `total - closed` says and the ETA is of.
  const live = new Set(openWork(items).map((i) => i.id));
  const counts = { total: inScope.length, closed: inScope.filter((i) => i.state === "closed").length, open: inScope.filter((i) => live.has(i.id)).length };
  if (!brief.scope && asks) scope = { ...counts, note: "the items its asks name" };
  else if (brief.scope) scope = { selector: brief.scope, ...counts };
  else scope.note = brief.epics.length ? "epics are named but not read yet (they arrive with NS-435's epics); add `scope:` to the brief until then" : "the brief has no scope selector";

  const state = new Map(items.map((i) => [i.id, i.state]));
  // Its own brief has no front matter to give a goal: its heading says what it is.
  const own = m.brief ? /^#\s+(.+)$/m.exec(brief.prose)?.[1]?.trim() : undefined;
  const planned = o.plan?.slice;
  const members = planned ? items.filter((i) => planned.members.includes(i.id) && i.state !== "closed") : [];
  const slice = planned && { name: planned.name, total: planned.members.length, open: members.length, defects: members.filter((i) => isDefect(i) && planned.gate.pri.includes(i.pri)).map((i) => i.id) };
  const left = scope.total - scope.closed;
  const f = pace({ remaining: left, weeks: scope.total ? await weeksOf(ctx, items, inScope.map((i) => i.id)) : [] });
  const target = brief.target ?? (row.target || undefined);
  const verdict = scope.total === 0 ? { status: "unknown" as Status, why: "the scope has no items" } : judge(f.eta, target, now);
  // A mission days old has little of its own behind the pace: say how old it is.
  const age = row.started ? Math.floor((now.getTime() - Date.parse(`${row.started}T00:00:00Z`)) / DAY) : NaN;
  const young = age >= 0 && age < f.velocity.days ? `; the mission is ${age ? `${many(age, "day")} old` : "new today"}` : "";
  const from = f.eta && left ? `${left} left; ${f.velocity.closed} of the scope closed in ${many(f.velocity.days, "day")}${young}` : undefined;
  const unjudged = scope.total > 0 && !brief.targets.some((t) => /^register:\s*no open in scope$/i.test(t.trim()));
  const held = targets.filter((t) => t.outcome === "holds").length;
  const view: Omit<MissionView, "line"> = {
    id: row.id,
    ...(row.name ? { name: row.name } : {}),
    ...(id ? { number: id.number, phase: id.phase, revision: id.revision } : {}),
    state: row.state,
    ...(row.started ? { started: row.started } : {}),
    ...(brief.goal ? { goal: brief.goal } : own ? { goal: own } : {}),
    brief: path,
    ...(target ? { target } : {}),
    ...(brief.forced ? { forced: brief.forced } : {}),
    targets,
    holding: { held, total: targets.length },
    epics: brief.epics,
    initiatives: brief.initiatives,
    ...(asks ? { asks: { total: asks.length, recent: asks.slice(0, ASKS_SHOWN).map((a) => ({ date: a.date, title: a.title, path: a.path, items: a.items.length, open: a.items.filter((x) => state.get(x) !== "closed") })) } } : {}),
    ...(slice ? { slice } : {}),
    scope,
    velocity: f.velocity,
    eta: f.eta,
    ...(f.why ? { eta_why: f.why } : {}),
    ...(from ? { eta_from: from } : {}),
    ...(unjudged ? { remark: 'no target judges the scope: add "register: no open in scope"' } : {}),
    ...verdict,
  };
  return { ...view, line: missionLine(view) };
}

/** `hs mission` and the kernel's `mission` op: the active mission, or null. */
export async function missionReport(ctx: RunContext, items: Item[], o: { now?: Date; plan?: PlanView } = {}): Promise<MissionReport> {
  const m = requireMissions(ctx);
  const { rows } = await readMissionRegister(ctx.root, m);
  const active = rows.filter((r) => r.state === "active");
  if (active.length !== 1) return { mission: null };
  return { mission: await missionView(ctx, items, active[0]!, o) };
}

/** One condition of the goal that is not known to hold, and what is open for it. `open` is left out where hs cannot tell what would be. */
export interface PathStep { requirement: string; outcome: "fails" | "unknown"; open?: string[]; why: string }

/** The one thing a requirement names (`ratchet:tests` → tests), which an item about it would name too; `pins` alone names nothing. */
const named = (req: string): string | undefined => /^(?!register:)[a-z]+:\s*([\w./-]+)/i.exec(req.trim())?.[1];

/**
 * Pure (NS-801). What stands between here and the mission's goal: each target that does not hold, first those with nothing open for them,
 * then those with work open, then those hs does not know. A register rule's items are the ones it was judged on; another check's are the open
 * items that name it. Nothing is guessed: a check that names nothing (`pins`) says what is wrong instead of who has it.
 */
export function pathTo(targets: TargetView[], items: Pick<Item, "id" | "state" | "what">[]): PathStep[] {
  const live = items.filter((i) => i.state !== "closed");
  const ids = new Set(live.map((i) => i.id));
  const steps = targets.flatMap((t): PathStep[] => {
    if (t.outcome === "holds") return [];
    const { requirement, outcome } = t;
    const why = t.detail[0] ?? "";
    if (outcome === "unknown") return [{ requirement, outcome, why }];
    if (staticTarget(requirement)) return [{ requirement, outcome, open: t.detail.map((d) => d.split(" ")[0]!).filter((id) => ids.has(id)), why }];
    const name = named(requirement);
    if (!name) return [{ requirement, outcome, why }];
    const word = new RegExp(`(?<![\\w./-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-])`);
    return [{ requirement, outcome, open: live.filter((i) => word.test(i.what)).map((i) => i.id), why }];
  });
  const place = (s: PathStep) => (s.outcome === "unknown" ? 3 : s.open === undefined ? 2 : s.open.length ? 1 : 0);
  return steps.map((s, k) => ({ s, k })).sort((a, b) => place(a.s) - place(b.s) || a.k - b.k).map(({ s }) => s);
}

/** hs mission path: the steps, each with its items, or with what to run where nothing is open. */
export function pathFrame(v: MissionView, steps: PathStep[], items: Pick<Item, "id" | "what">[]): Frame {
  const what = new Map(items.map((i) => [i.id, i.what]));
  const bare = steps.filter((s) => s.open?.length === 0).length;
  const [fails, unknown] = [steps.filter((s) => s.outcome === "fails").length, steps.filter((s) => s.outcome === "unknown").length];
  const says = [...(fails ? [`${fails} ${fails === 1 ? "does" : "do"} not`] : []), ...(bare ? [`nothing is open for ${bare} of these`] : []), ...(unknown ? [`${unknown} not known`] : [])];
  const lines = (s: PathStep): string[] => {
    if (s.outcome === "unknown") return [`not known: ${s.why}`];
    if (!s.open) return [s.why];
    if (!s.open.length) return [s.why, `nothing is open for this: hs register add --what "${s.requirement} does not hold: …" --apply files it`].filter(Boolean);
    return listed(s.open, (id) => `${id}  ${clause(what.get(id) ?? "", 90)}`, "mission path --json", { most: 5 });
  };
  const about = [v.name ?? v.id, ...(v.name ? [v.id] : [])].join(" · ");
  if (!v.targets.length) return { name: "MISSION path", about, lede: ["the brief lists no targets, so there is no condition to compare with: add targets to its front matter"], aspects: [] };
  return {
    name: "MISSION path",
    about,
    lede: [`${v.holding.held} of ${many(v.holding.total, "target")} hold${says.length ? `; ${says.join(", ")}` : ": nothing stands between here and the goal"}`],
    aspects: [],
    after: steps.flatMap((s) => [`${s.outcome === "fails" ? "✗" : "?"} ${s.requirement}`, ...lines(s).map((l) => `    ${l}`)]),
  };
}

const few = (ids: string[]) => `${ids.slice(0, 6).join(" ")}${ids.length > 6 ? ` and ${ids.length - 6} more` : ""}`;

/** What `hs mission` shows. With `only`, one aspect: its lines whole. */
export function missionFrame(v: MissionView): Frame {
  const mark = (o: string): Mark => (o === "holds" ? "✓" : o === "fails" ? "✗" : "?");
  const said = (t: TargetView) => `${mark(t.outcome)} ${t.requirement}${t.outcome === "holds" ? "" : `  (${t.outcome}${t.detail[0] ? `: ${t.detail[0]}` : ""})`}`;
  const aspects: Aspect[] = [];
  if (v.goal) aspects.push({ name: "goal", value: v.goal });
  aspects.push({ name: "brief", value: v.brief });
  if (v.forced) aspects.push({ name: "forced", value: `advanced with --force from ${v.forced.from ?? "an earlier revision"}: ${v.forced.reason}` });
  aspects.push({ name: "targets", ...(v.targets.length ? { mark: v.targets.some((t) => t.outcome === "fails") ? "✗" as const : v.holding.held === v.holding.total ? "✓" as const : "?" as const } : {}), value: `${v.targets.length ? `${v.holding.held}/${v.holding.total} hold` : "none: the brief lists no targets, so the mission gate holds vacuously"}${v.remark ? `; ${v.remark}` : ""}`, lines: v.targets.map(said) });
  aspects.push({ name: "scope", value: `${v.scope.closed} closed, ${v.scope.total - v.scope.closed} left of ${v.scope.total}${v.scope.selector ? `  where ${v.scope.selector}` : ""}${v.scope.note ? `  (${v.scope.note})` : ""}` });
  if (v.slice) aspects.push({ name: "slice", value: `${v.slice.name}: ${v.slice.open} left of ${v.slice.total}${v.slice.defects.length ? `; ${v.slice.defects.length} live defect${v.slice.defects.length === 1 ? "" : "s"}: ${few(v.slice.defects)}` : "; no live defect"}` });
  if (v.asks) aspects.push({ name: "asks", value: `${v.asks.total}${v.asks.recent.length ? ", newest first" : ""}`, lines: v.asks.recent.map((a) => `${a.date}  ${a.title}: ${!a.items ? "names no item" : a.open.length ? `${a.open.length} left of ${a.items}: ${few(a.open)}` : `all ${a.items} closed`}`) });
  if (v.epics.length) aspects.push({ name: "epics", value: v.epics.join(", ") });
  if (v.initiatives.length) aspects.push({ name: "initiatives", value: v.initiatives.join(", ") });
  aspects.push({ name: "velocity", value: v.velocity.closed ? `${v.velocity.closed} of the scope closed in ${many(v.velocity.days, "day")} (by week, latest first: ${v.velocity.per_week.join(", ")})` : "nothing of the scope seen to close" });
  aspects.push({ name: "eta", value: `${etaText(v.eta)}${v.eta_why ?? v.eta_from ? ` (${v.eta_why ?? v.eta_from})` : ""}` });
  aspects.push({ name: "status", value: `${v.status}: ${v.why}` });
  return {
    name: "MISSION",
    about: `${v.id}${v.name ? ` (${v.name})` : ""}  ${v.phase ? `phase ${v.phase}, revision ${v.revision}, ` : ""}${v.state}${v.started ? `, started ${v.started}` : ""}${v.target ? `, target ${v.target}` : ""}`,
    lede: [v.line],
    aspects,
  };
}

// ---- Writes ----

export interface Plan {
  /** What would be written, as sentences. */
  actions: string[];
  /** Files to write, relative to the root, whole. */
  files: { path: string; text: string }[];
  /** The mission's name, when the plan gives it one (`new` mints it when --name is left out). */
  name?: string;
  id: string;
  from?: string;
}

const today = (now = new Date()) => dayOf(now);

/** The register text with `row` appended to its table (a new register when the file is missing or has no table). */
function withRow(text: string, row: Omit<MissionRow, "line">): string {
  const t = tables(text).find((x) => x.header.includes("id"));
  if (!t) return `${text.trim() ? `${text.trimEnd()}\n\n` : REGISTER_INTRO}${TABLE_HEADER}${rowLine([...MISSION_COLUMNS], row)}\n`;
  const lines = text.split("\n");
  lines.splice(t.end, 0, rowLine(t.header, row));
  return lines.join("\n");
}

/** The register text with these cells of one row (and nothing else) changed. */
function withCells(text: string, row: MissionRow, cells: Partial<Record<(typeof MISSION_COLUMNS)[number], string>>): string {
  const lines = text.split("\n");
  const t = tables(text).find((x) => x.start < row.line - 1 && row.line - 1 < x.end)!;
  lines[row.line - 1] = rowLine(t.header, { ...row, ...cells });
  return lines.join("\n");
}

const proseFor = (id: string, name: string | undefined, note: string) => `# ${id}${name ? ` (${name})` : ""}\n\n${note}\n`;

/** hs writes a mission register and briefs of its own shape, never a repository's own brief (NS-572). */
const refuseOwn = (m: Missions) => {
  if (m.brief) throw new Error(`[missions] brief = "${m.brief}" is this repository's own brief, which hs only reads: to move on, point it at the next one`);
};

/** Plans `hs mission new N`: refuses an id that exists, or a phase or name that is not allowed. */
export async function planNew(ctx: RunContext, n: string, o: { phase?: string; name?: string; goal?: string }): Promise<Plan> {
  const m = requireMissions(ctx);
  refuseOwn(m);
  if (!/^\d+$/.test(n)) throw new Error(`mission number must be a whole number, not "${n}"`);
  const phase = o.phase ?? m.phases[0]!;
  if (!m.phases.includes(phase)) throw new Error(`unknown phase "${phase}" (phases: ${m.phases.join(", ")})`);
  if (o.name && !NAME.test(o.name)) throw new Error(`name "${o.name}" is not adjective-animal (lowercase words joined by a hyphen, for example keen-otter)`);
  const id = missionId(Number(n), phase, 1);
  const reg = await readMissionRegister(ctx.root, m);
  const brief = briefPathOf(m, parseMissionId(id)!);
  if (reg.rows.some((r) => r.id === id)) throw new Error(`${id} already exists in ${m.register}`);
  if (existsSync(join(ctx.root, brief))) throw new Error(`${brief} already exists; refusing to overwrite it`);
  // No --name: mint one the way pals are named (packages/postbox/src/names.ts): alliterative adjective-animal,
  // the same for the same mission number, never one this register already uses. --name overrides it.
  const name = o.name ?? mintName(`mission-${n}`, new Set(reg.rows.map((r) => r.name).filter(Boolean))).name;
  const row = { id, name, state: "planned", started: "", target: "", brief };
  return {
    id,
    name,
    actions: [`add ${id} (${name}) to ${m.register}, state planned`, `write the brief skeleton ${brief}`],
    files: [
      { path: m.register, text: withRow(reg.text, row) },
      { path: brief, text: renderBrief({ goal: o.goal ?? "", targets: [], epics: [], initiatives: [], scope: "" }, proseFor(id, name, "Why this mission, what done looks like, and what is out of scope.")) },
    ],
  };
}

/**
 * Plans `hs mission advance`: the active mission becomes done, and the next revision (`revision`) or the next phase
 * (the default; the last phase continues with a new revision) becomes active, with a brief carried over from the old one,
 * or its own where it was planned (NS-991).
 */
export async function planAdvance(ctx: RunContext, o: { revision?: boolean; reason?: string; now?: Date }): Promise<Plan> {
  const m = requireMissions(ctx);
  refuseOwn(m);
  const row = await activeRow(ctx.root, m);
  const id = parseMissionId(row.id)!;
  const { brief } = await readBrief(ctx.root, m, row);
  const at = m.phases.indexOf(id.phase);
  const nextPhase = !o.revision && at >= 0 && at < m.phases.length - 1 ? m.phases[at + 1]! : id.phase;
  const next = missionId(id.number, nextPhase, nextPhase === id.phase ? id.revision + 1 : 1);
  const reg = await readMissionRegister(ctx.root, m);
  const there = reg.rows.find((r) => r.id === next);
  if (there && there.state !== "planned") throw new Error(`${next} already exists in ${m.register}, ${there.state || "with no state"}`);
  if (there) {
    const own = await readBrief(ctx.root, m, there); // one that cannot be read opens nothing
    const started = today(o.now);
    const brief = o.reason ? [{ path: own.path, text: renderBrief({ ...own.brief, forced: { reason: o.reason, from: row.id } }, own.brief.prose) }] : [];
    return {
      id: next,
      from: row.id,
      actions: [`mark ${row.id} done in ${m.register}`, `make ${next}${there.name ? ` (${there.name})` : ""}, which is planned, active from ${started}`, `leave ${own.path} as it is${o.reason ? `, but for: forced: ${o.reason}` : ""}`],
      files: [{ path: m.register, text: withCells(withCells(reg.text, row, { state: "done" }), there, { state: "active", started }) }, ...brief],
    };
  }
  const path = briefPathOf(m, parseMissionId(next)!);
  if (existsSync(join(ctx.root, path))) throw new Error(`${path} already exists; refusing to overwrite it`);
  const nr = { id: next, name: row.name, state: "active", started: today(o.now), target: brief.target ?? row.target, brief: path };
  const { forced: _old, prose: _prose, ...carried } = brief;
  return {
    id: next,
    from: row.id,
    actions: [`mark ${row.id} done in ${m.register}`, `add ${next}${row.name ? ` (${row.name})` : ""} as active`, `write ${path}, carrying over the goal, targets, scope and initiatives${o.reason ? `; forced: ${o.reason}` : ""}`],
    files: [
      { path: m.register, text: withRow(withCells(reg.text, row, { state: "done" }), nr) },
      { path, text: renderBrief({ ...carried, ...(o.reason ? { forced: { reason: o.reason, from: row.id } } : {}) }, proseFor(next, row.name || undefined, `Continues ${row.id}.${o.reason ? ` Advanced with --force: ${o.reason}` : ""}`)) },
    ],
  };
}

/** Writes a plan: the register is read and the plan made again under the NS-423 lock, so a change since the dry run is never overwritten; every file is written whole or not at all. */
export async function applyPlan(ctx: RunContext, make: () => Promise<Plan>): Promise<Plan> {
  return withLock(ctx.root, "missions", async () => {
    const plan = await make();
    for (const f of [...plan.files].reverse()) await writeAtomic(join(ctx.root, f.path), f.text); // the brief first: a row never points at nothing
    return plan;
  });
}
