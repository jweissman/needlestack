// Missions (docs/design/2026-12-09-ways-of-working.md section 1): status and ETA from evidence, the mission gate,
// and the writes (`new`, `advance`). The register, ids, briefs and lint are in mission-register.ts.
// Status is never typed in: targets are judged by the ordinary gate machinery, scope is read from the register,
// velocity from its history in git.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { RunContext } from "./execute.ts";
import type { Aspect, Frame, Mark } from "./frame.ts";
import { runGate } from "./gate.ts";
import { notObserved } from "./observation.ts";
import { registerVersions, transitions } from "./history.ts";
import { withLock, writeAtomic } from "./lock.ts";
import {
  briefOf, briefPathOf, missionId, missionsOf, MISSION_COLUMNS, NAME, parseBrief, parseMissionId, readAsks, readMissionRegister, REGISTER_INTRO, renderBrief, TABLE_HEADER, rowLine,
  type Brief, type MissionRow, type Missions,
} from "./mission-register.ts";
import type { PlanView } from "./next-plan.ts";
import { isDefect, isWork, tables, type Item } from "./register.ts";
import { closedWindows, itemPicker, type SprintWindow } from "./sprint.ts";
import { mintName } from "../../../packages/postbox/src/names.ts";

const DAY = 86_400_000;
/** How many sprints of velocity are read. */
export const SPRINTS_READ = 3;
/** Fewer sprints of observed history than this and the ETA is unknown. */
export const MIN_HISTORY = 2;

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
  /** `sprints` names the closed sprints counted (NS-691); without it they are windows of `[sprint] days`. */
  velocity: { sprint_days: number; observed_sprints: number; per_sprint: number[]; sprints?: string[] };
  /** Sprints to go, a range; null when unknown (see eta_why). */
  eta: { min: number; max: number } | null;
  eta_why?: string;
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

function sprintDays(ctx: RunContext): number {
  const d = (ctx.config as { sprint?: { days?: number } }).sprint?.days;
  return typeof d === "number" && d > 0 ? d : 14;
}

/** A run context with the mission's targets as an ad-hoc gate named `mission` (an own [gate.mission] is replaced while it runs). */
export function withMissionGate(ctx: RunContext, id: string, targets: string[]): RunContext {
  // Copied by its descriptors: `{ ...config }` would read config.support, which looks for the repository's scripts (NS-645).
  const config = Object.defineProperties({} as RunContext["config"], Object.getOwnPropertyDescriptors(ctx.config));
  config.gate = { ...ctx.config.gate, mission: { description: `the targets of mission ${id}`, requires: targets } };
  return { ...ctx, config };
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

/** "3–4 sprints", "3 sprints", "unknown". */
export const etaText = (eta: MissionView["eta"]): string => (!eta ? "unknown" : eta.min === eta.max ? `${eta.max} ${eta.max === 1 ? "sprint" : "sprints"}` : `${eta.min}–${eta.max} sprints`);

/** The one line other reports will lead with (NS-434): `mission m22-beta-r3 keen-otter · on track · ETA 3–4 sprints · 14/31 scope`. */
export const missionLine = (v: Pick<MissionView, "id" | "name" | "status" | "eta" | "scope">): string =>
  `mission ${v.id}${v.name ? ` ${v.name}` : ""} · ${v.status} · ETA ${etaText(v.eta)} · ${v.scope.closed}/${v.scope.total} scope`;

/**
 * Pure. Velocity is scope items closed per sprint, over the last SPRINTS_READ sprints that history covers, read from
 * observed transitions only: an item first seen already closed was not closed by anyone we watched (NS-428).
 * NS-691: a sprint is one that was closed, from the close before it to its own; where fewer than MIN_HISTORY are on
 * record, sprints are windows of the configured length ending now. The ETA is remaining / velocity as a min-max range over the
 * sprints that closed anything; unknown below MIN_HISTORY sprints of history, or when none closed anything.
 */
export function forecast(o: { remaining: number; closes: Date[]; firstSeen?: Date; now: Date; days: number; /** Closed sprints, latest first. */ sprints?: SprintWindow[] }): { per_sprint: number[]; observed: number; days: number; sprints?: string[]; eta: MissionView["eta"]; why?: string } {
  // Only sprints history covers from their start: one it begins inside would count as slow.
  const closed = (o.sprints ?? []).filter((w) => o.firstSeen && w.from >= o.firstSeen && w.to <= o.now).slice(0, SPRINTS_READ);
  const real = closed.length >= MIN_HISTORY;
  const span = o.firstSeen ? Math.max(0, o.now.getTime() - o.firstSeen.getTime()) : 0;
  const observed = real ? closed.length : Math.min(SPRINTS_READ, Math.floor(span / (o.days * DAY)));
  const windows = real ? closed : Array.from({ length: observed }, (_, k) => ({ from: new Date(o.now.getTime() - (k + 1) * o.days * DAY), to: new Date(o.now.getTime() - k * o.days * DAY) }));
  const per = windows.map((w) => o.closes.filter((d) => d > w.from && d <= w.to).length);
  const said = {
    per_sprint: per,
    observed,
    days: real ? Math.max(0.1, Math.round(closed.reduce((n, w) => n + (w.to.getTime() - w.from.getTime()), 0) / closed.length / DAY * 10) / 10) : o.days,
    ...(real ? { sprints: closed.map((w) => w.id) } : {}),
  };
  if (o.remaining === 0) return { ...said, eta: { min: 0, max: 0 } };
  if (observed < MIN_HISTORY) return { ...said, eta: null, why: `fewer than ${MIN_HISTORY} sprints of history (${observed} observed)` };
  const live = per.filter((n) => n > 0);
  if (!live.length) return { ...said, eta: null, why: "no scope item closed in the sprints observed (zero velocity)" };
  return { ...said, eta: { min: Math.ceil(o.remaining / Math.max(...live)), max: Math.ceil(o.remaining / Math.min(...live)) } };
}

/**
 * Pure. on track: the ETA's upper end is within the target; at risk: the range straddles it; off track: even the
 * lower end is past it. unknown: no target, or no ETA. A target that regressed this sprint would also be off track;
 * that is not judged here, because reading it needs the previous sprint's gate result, which hs does not keep.
 */
export function judge(eta: MissionView["eta"], target: string | undefined, now: Date, days: number): { status: Status; why: string } {
  if (!target) return { status: "unknown", why: "the brief names no target date" };
  if (!eta) return { status: "unknown", why: "there is no ETA to compare with the target" };
  const end = Date.parse(`${target}T23:59:59Z`);
  if (Number.isNaN(end)) return { status: "unknown", why: `target "${target}" is not a date (YYYY-MM-DD)` };
  const by = (sprints: number) => new Date(now.getTime() + sprints * days * DAY).toISOString().slice(0, 10);
  if (now.getTime() + eta.max * days * DAY <= end) return { status: "on track", why: `the ETA's upper end (${by(eta.max)}) is within the target ${target}` };
  if (now.getTime() + eta.min * days * DAY > end) return { status: "off track", why: `even the ETA's lower end (${by(eta.min)}) is past the target ${target}` };
  return { status: "at risk", why: `the ETA range ${by(eta.min)} to ${by(eta.max)} straddles the target ${target}` };
}

/** A target a read can judge from the register alone, with nothing recorded: a register rule. */
const staticTarget = (req: string): boolean => req.trim().startsWith("register:");

/**
 * The headline's targets (NS-609, reads are observations): a register rule is judged from the rows in hand; every other
 * target is the verdict a recorded gate left for it at this revision and these inputs (the last verify, or the mission gate),
 * or unknown, naming the command that records one. No boundary, pin, lint or measure runs to print a headline.
 */
async function recordedTargets(ctx: RunContext, row: MissionRow, targets: string[]): Promise<TargetView[]> {
  const { keptEvidence } = await import("./facts.ts");
  const { revisionNow } = await import("./execute.ts");
  const { worktreeDigest, inputsChanged } = await import("./worktree.ts");
  const revision = revisionNow(ctx.root);
  const applicable = ["verify", "gate:mission"]
    .map((n) => keptEvidence(ctx.root, n))
    .filter((e): e is NonNullable<typeof e> => !!e && e.revision === revision && (!revision.endsWith("+dirty") || (e.inputs !== undefined && !inputsChanged(e.inputs, worktreeDigest(ctx.root)))))
    .sort((a, b) => b.created.localeCompare(a.created));
  const live = targets.filter(staticTarget);
  const judged = live.length ? (await runGate({ ...withMissionGate(ctx, row.id, live), run: false }, "mission", { keep: false })).requirements : [];
  return targets.map((t): TargetView => {
    if (staticTarget(t)) {
      const r = judged.find((x) => x.requirement === t)!;
      return { requirement: r.requirement, outcome: r.outcome ?? (r.passed ? "holds" : "fails"), detail: r.detail };
    }
    const v = applicable.flatMap((e) => e.verdicts).find((x) => x.rule.trim() === t.trim());
    if (v) return { requirement: t, outcome: v.outcome, detail: v.explanation };
    // The command that records it: the measure's own, a task's own, else the gate that holds the rest.
    const refresh = /^measure:\s*(\S+)/.exec(t.trim()) ? `hs measure ${/^measure:\s*(\S+)/.exec(t.trim())![1]}` : t.trim().startsWith("repo:") ? `hs run ${t.trim()}` : "hs verify";
    return { requirement: t, outcome: "unknown", detail: [notObserved(`\`${t}\``, refresh)] };
  });
}

/** One mission as it stands: its brief, its targets judged by the gate machinery, scope, velocity, ETA and status. */
export async function missionView(ctx: RunContext, items: Item[], row: MissionRow, o: { run?: boolean; now?: Date; /** False for a read that keeps no evidence (NS-521). */ keep?: boolean; /** The headline of another report: targets come from recorded verdicts (NS-609). */ recorded?: boolean; /** The [plan] view (NS-531), which only a command that may run it passes. */ plan?: PlanView } = {}): Promise<MissionView> {
  const m = requireMissions(ctx);
  const now = o.now ?? new Date();
  const { path, brief } = await readBrief(ctx.root, m, row);
  const id = parseMissionId(row.id);
  if (!id && !m.brief) throw new Error(`${row.id} is not a mission id (m<N>-<phase>-r<k>)`);

  let targets: TargetView[] = [];
  if (brief.targets.length && o.recorded) targets = await recordedTargets(ctx, row, brief.targets);
  else if (brief.targets.length) {
    const g = await runGate({ ...withMissionGate(ctx, row.id, brief.targets), run: o.run ?? false }, "mission", { keep: o.keep });
    targets = g.requirements.map((r) => ({ requirement: r.requirement, outcome: r.outcome ?? (r.passed ? "holds" : "fails"), detail: r.detail }));
  }

  // Scope: epics will select it; until they exist, `scope` in the front matter is a selector in the --where language.
  const work = items.filter(isWork);
  let scope: MissionView["scope"] = { total: 0, closed: 0, open: 0 };
  const asks = m.asks ? await readAsks(ctx.root, m.asks, items) : undefined;
  const asked = new Set(asks?.flatMap((a) => a.items));
  const inScope = brief.scope ? work.filter(itemPicker(brief.scope, ctx.config)) : work.filter((i) => asked.has(i.id));
  if (!brief.scope && asks) {
    scope = { total: inScope.length, closed: inScope.filter((i) => i.state === "closed").length, open: inScope.filter((i) => i.state !== "closed").length, note: "the items its asks name" };
  } else if (brief.scope) {
    scope = { selector: brief.scope, total: inScope.length, closed: inScope.filter((i) => i.state === "closed").length, open: inScope.filter((i) => i.state !== "closed").length };
  } else scope.note = brief.epics.length ? "epics are named but not read yet (they arrive with NS-435's epics); add `scope:` to the brief until then" : "the brief has no scope selector";
  const ids = new Set(inScope.map((i) => i.id));

  const days = sprintDays(ctx);
  let closes: Date[] = [];
  let firstSeen: Date | undefined;
  if (scope.total) {
    const versions = await registerVersions(ctx.root, ctx.config.register);
    firstSeen = versions[0] ? new Date(versions[0].at) : undefined;
    closes = transitions(versions)
      .events.filter((e) => e.change === "state" && e.to === "closed" && e.from !== "closed" && ids.has(e.id))
      .map((e) => new Date(e.at));
  }
  const state = new Map(items.map((i) => [i.id, i.state]));
  // Its own brief has no front matter to give a goal: its heading says what it is.
  const own = m.brief ? /^#\s+(.+)$/m.exec(brief.prose)?.[1]?.trim() : undefined;
  const planned = o.plan?.slice;
  const members = planned ? items.filter((i) => planned.members.includes(i.id) && i.state !== "closed") : [];
  const slice = planned && { name: planned.name, total: planned.members.length, open: members.length, defects: members.filter((i) => isDefect(i) && planned.gate.pri.includes(i.pri)).map((i) => i.id) };
  const f = forecast({ remaining: scope.open, closes, firstSeen, now, days, sprints: scope.total ? closedWindows(ctx.root, ctx.config) : [] });
  const target = brief.target ?? (row.target || undefined);
  const verdict = scope.total === 0 ? { status: "unknown" as Status, why: "the scope has no items" } : judge(f.eta, target, now, f.days);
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
    velocity: { sprint_days: f.days, observed_sprints: f.observed, per_sprint: f.per_sprint, ...(f.sprints ? { sprints: f.sprints } : {}) },
    eta: f.eta,
    ...(f.why ? { eta_why: f.why } : {}),
    ...verdict,
  };
  return { ...view, line: missionLine(view) };
}

/** `hs mission` and the kernel's `mission` op: the active mission, or null. */
export async function missionReport(ctx: RunContext, items: Item[], o: { run?: boolean; now?: Date; /** False for a read that keeps no evidence (NS-521). */ keep?: boolean; recorded?: boolean; plan?: PlanView } = {}): Promise<MissionReport> {
  const m = requireMissions(ctx);
  const { rows } = await readMissionRegister(ctx.root, m);
  const active = rows.filter((r) => r.state === "active");
  if (active.length !== 1) return { mission: null };
  return { mission: await missionView(ctx, items, active[0]!, o) };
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
  aspects.push({ name: "targets", ...(v.targets.length ? { mark: v.targets.some((t) => t.outcome === "fails") ? "✗" as const : v.holding.held === v.holding.total ? "✓" as const : "?" as const } : {}), value: v.targets.length ? `${v.holding.held}/${v.holding.total} hold` : "none: the brief lists no targets, so the mission gate holds vacuously", lines: v.targets.map(said) });
  aspects.push({ name: "scope", value: `${v.scope.closed} closed, ${v.scope.open} open of ${v.scope.total}${v.scope.selector ? `  where ${v.scope.selector}` : ""}${v.scope.note ? `  (${v.scope.note})` : ""}` });
  if (v.slice) aspects.push({ name: "slice", value: `${v.slice.name}: ${v.slice.open} open of ${v.slice.total}${v.slice.defects.length ? `; ${v.slice.defects.length} live defect${v.slice.defects.length === 1 ? "" : "s"}: ${few(v.slice.defects)}` : "; no live defect"}` });
  if (v.asks) aspects.push({ name: "asks", value: `${v.asks.total}${v.asks.recent.length ? ", newest first" : ""}`, lines: v.asks.recent.map((a) => `${a.date}  ${a.title}: ${!a.items ? "names no item" : a.open.length ? `${a.open.length} open of ${a.items}: ${few(a.open)}` : `all ${a.items} closed`}`) });
  if (v.epics.length) aspects.push({ name: "epics", value: v.epics.join(", ") });
  if (v.initiatives.length) aspects.push({ name: "initiatives", value: v.initiatives.join(", ") });
  aspects.push({ name: "velocity", value: v.velocity.observed_sprints ? `${v.velocity.per_sprint.join(", ")} closed per sprint, latest first (${v.velocity.sprints ? `${v.velocity.sprints.join(", ")}; about ${v.velocity.sprint_days} days each` : `${v.velocity.sprint_days}-day sprints`})` : `none observed yet (${v.velocity.sprint_days}-day sprints)` });
  aspects.push({ name: "eta", value: `${etaText(v.eta)}${v.eta_why ? ` (${v.eta_why})` : ""}` });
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

const today = (now = new Date()) => now.toISOString().slice(0, 10);

/** The register text with `row` appended to its table (a new register when the file is missing or has no table). */
function withRow(text: string, row: Omit<MissionRow, "line">): string {
  const t = tables(text).find((x) => x.header.includes("id"));
  if (!t) return `${text.trim() ? `${text.trimEnd()}\n\n` : REGISTER_INTRO}${TABLE_HEADER}${rowLine([...MISSION_COLUMNS], row)}\n`;
  const lines = text.split("\n");
  lines.splice(t.end, 0, rowLine(t.header, row));
  return lines.join("\n");
}

/** The register text with one row's state (and nothing else) changed. */
function withState(text: string, row: MissionRow, state: string): string {
  const lines = text.split("\n");
  const t = tables(text).find((x) => x.start < row.line - 1 && row.line - 1 < x.end)!;
  lines[row.line - 1] = rowLine(t.header, { ...row, state });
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
 * (the default; the last phase continues with a new revision) becomes active, with a brief carried over from the old one.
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
  if (reg.rows.some((r) => r.id === next)) throw new Error(`${next} already exists in ${m.register}`);
  const path = briefPathOf(m, parseMissionId(next)!);
  if (existsSync(join(ctx.root, path))) throw new Error(`${path} already exists; refusing to overwrite it`);
  const nr = { id: next, name: row.name, state: "active", started: today(o.now), target: brief.target ?? row.target, brief: path };
  const { forced: _old, prose: _prose, ...carried } = brief;
  return {
    id: next,
    from: row.id,
    actions: [`mark ${row.id} done in ${m.register}`, `add ${next}${row.name ? ` (${row.name})` : ""} as active`, `write ${path}, carrying over the goal, targets, scope and initiatives${o.reason ? `; forced: ${o.reason}` : ""}`],
    files: [
      { path: m.register, text: withRow(withState(reg.text, row, "done"), nr) },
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
