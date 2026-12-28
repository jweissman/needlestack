// Missions, the part every layer may read (docs/design/2026-12-09-ways-of-working.md section 1): the mission
// register (a Markdown table), the id grammar, the brief's front matter, and lint. Status, ETA and the commands that
// write are in missions.ts. Nothing here runs unless `[missions]` is in .haystack.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { HaystackConfig, LintIssue, MissionsConfig } from "../../../packages/protocol/src/index.ts";
import { parseRegister } from "./register-parse.ts";
import type { Item } from "./register.ts";

export const MISSION_STATES = ["planned", "active", "done", "dropped"] as const;
export const MISSION_COLUMNS = ["id", "name", "state", "started", "target", "brief"] as const;
export const DEFAULT_PHASES = ["alpha", "beta", "gamma"];
const ID = /^m(\d+)-([a-z][a-z0-9]*)-r(\d+)$/;
/** A name is a label: adjective-animal, lowercase, one hyphen. */
export const NAME = /^[a-z]+-[a-z]+$/;

export interface Missions {
  register: string;
  dir: string;
  phases: string[];
  /** NS-572: the repository's own brief, which is then the active mission, and where its asks are. */
  brief?: string;
  asks?: string;
}

/** The mission settings with their defaults, or undefined when `[missions]` is not declared (then nothing exists). */
export function missionsOf(config: HaystackConfig): Missions | undefined {
  const m: MissionsConfig | undefined = config.missions;
  if (!m) return undefined;
  return { register: m.register ?? "docs/missions.md", dir: m.dir ?? "docs/missions", phases: m.phases?.length ? m.phases : DEFAULT_PHASES, ...(m.brief ? { brief: m.brief, ...(m.asks ? { asks: m.asks.replace(/\/+$/, "") } : {}) } : {}) };
}

export interface MissionId {
  number: number;
  phase: string;
  revision: number;
}

export function parseMissionId(id: string): MissionId | undefined {
  const m = ID.exec(id);
  return m ? { number: Number(m[1]), phase: m[2]!, revision: Number(m[3]) } : undefined;
}
export const missionId = (n: number, phase: string, k: number) => `m${n}-${phase}-r${k}`;

/** Where a revision's brief is by default: `<dir>/<N>/<phase>/r<k>/brief.md`. */
export const briefPathOf = (m: Missions, id: MissionId) => `${m.dir}/${id.number}/${id.phase}/r${id.revision}/brief.md`;

export interface MissionRow {
  id: string;
  name: string;
  state: string;
  started: string;
  target: string;
  /** The brief column as written; empty means the default place. */
  brief: string;
  /** 1-based line in the register file. */
  line: number;
}

const blank = (s: string | undefined) => (!s || /^[-—–]+$/.test(s.trim()) ? "" : s.trim());

export interface MissionRegister {
  path: string;
  text: string;
  exists: boolean;
  rows: MissionRow[];
}

/** What a repository's own brief is called: `m22-beta` from a path like doc/mission-22/beta/BRIEF.md, else its directory's name. */
export function ownId(path: string, phases: string[]): string {
  const parts = path.split("/").slice(0, -1);
  const n = parts.map((p) => /(\d+)$/.exec(p)?.[1]).filter(Boolean).at(-1);
  const phase = parts.findLast((p) => phases.includes(p));
  return n ? `m${n}${phase ? `-${phase}` : ""}` : (parts.at(-1) ?? "mission");
}

export async function readMissionRegister(root: string, m: Missions): Promise<MissionRegister> {
  // A brief of the repository's own is the one mission, and it is active (NS-572).
  if (m.brief) return { path: m.brief, text: "", exists: true, rows: [{ id: ownId(m.brief, m.phases), name: "", state: "active", started: "", target: "", brief: m.brief, line: 1 }] };
  const file = Bun.file(join(root, m.register));
  const exists = await file.exists();
  const text = exists ? await file.text() : "";
  // The register's own table reading: the same cells, aliases aside, as every other register table.
  const rows = parseRegister(text, m.register)
    .filter((r) => !r.shape && r.cells.id)
    .map((r) => ({
      id: r.cells.id!.trim(),
      name: blank(r.cells.name),
      state: (r.cells.state ?? "").trim().toLowerCase(),
      started: blank(r.cells.started),
      target: blank(r.cells.target),
      brief: blank(r.cells.brief),
      line: r.line,
    }));
  return { path: m.register, text, exists, rows };
}

/** The brief a row points at, relative to the root. */
export const briefOf = (m: Missions, row: Pick<MissionRow, "id" | "brief">): string => {
  if (row.brief) return row.brief.replace(/^`|`$/g, "");
  const id = parseMissionId(row.id);
  return id ? briefPathOf(m, id) : "";
};

export interface Brief {
  goal?: string;
  /** Gate requirements, in the language of [gate.*] requires. */
  targets: string[];
  epics: string[];
  initiatives: string[];
  /** The date this revision should be met by (YYYY-MM-DD). */
  target?: string;
  /** Until epics exist: a selector in the `--where` language that picks the scope's items. */
  scope?: string;
  /** Set when the revision was reached with --force: why, and from which revision. */
  forced?: { reason: string; from?: string };
  prose: string;
}

const list = (v: unknown): string[] => (v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]).map((x) => String(x).trim()).filter(Boolean));
const day = (v: unknown): string | undefined => (v instanceof Date ? v.toISOString().slice(0, 10) : v === undefined || v === null || v === "" ? undefined : String(v).trim());

/** A brief's front matter (`---` … `---`, YAML) and the prose after it. Throws a sentence when the front matter does not read. */
export function parseBrief(text: string): Brief {
  const lines = text.split("\n");
  let front: Record<string, unknown> = {};
  let prose = text;
  if (lines[0]?.trim() === "---") {
    const close = lines.findIndex((l, k) => k > 0 && l.trim() === "---");
    if (close > 0) {
      try {
        const v = Bun.YAML.parse(lines.slice(1, close).join("\n"));
        if (v && typeof v === "object" && !Array.isArray(v)) front = v as Record<string, unknown>;
      } catch (e) {
        throw new Error(`front matter does not read: ${(e as Error).message}`);
      }
      prose = lines.slice(close + 1).join("\n").replace(/^\n+/, "");
    }
  }
  const forced = front.forced as { reason?: unknown; from?: unknown } | string | undefined;
  return {
    ...(typeof front.goal === "string" && front.goal ? { goal: front.goal.trim() } : {}),
    targets: list(front.targets),
    epics: list(front.epics),
    initiatives: list(front.initiatives),
    ...(day(front.target) ? { target: day(front.target)! } : {}),
    ...(typeof front.scope === "string" && front.scope.trim() ? { scope: front.scope.trim() } : {}),
    ...(forced ? { forced: typeof forced === "string" ? { reason: forced } : { reason: String(forced.reason ?? ""), ...(forced.from ? { from: String(forced.from) } : {}) } } : {}),
    prose,
  };
}

export interface Ask {
  date: string;
  path: string;
  title: string;
  /** The items it became: those it names, and those whose words cite its file. */
  items: string[];
}

/** The owner's asks, newest first (NS-572). An id counts only when the register has it. */
export async function readAsks(root: string, dir: string, items: Pick<Item, "id" | "what">[]): Promise<Ask[]> {
  const files = existsSync(join(root, dir)) ? readdirSync(join(root, dir)).filter((f) => /^\d{4}-\d\d-\d\d-.+\.md$/.test(f)).sort().reverse() : [];
  const known = new Set(items.map((i) => i.id));
  return Promise.all(files.map(async (f) => {
    const text = await Bun.file(join(root, dir, f)).text();
    const cited = items.filter((i) => i.what.includes(f)).map((i) => i.id);
    return {
      date: f.slice(0, 10),
      path: `${dir}/${f}`,
      title: /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? f.slice(11, -3),
      items: [...new Set([...[...text.matchAll(/(?<![\w-])[A-Z][A-Z0-9]*-\d+(?![\w-])/g)].map((m) => m[0]).filter((id) => known.has(id)), ...cited])],
    };
  }));
}

const q = (s: string) => JSON.stringify(s);
const block = (name: string, xs: string[]) => (xs.length ? `${name}:\n${xs.map((x) => `  - ${q(x)}`).join("\n")}` : `${name}: []`);

/** A brief as text: front matter (values quoted, so it reads back whole) then the prose. */
export function renderBrief(b: Omit<Brief, "prose">, prose: string): string {
  const front = [
    `goal: ${q(b.goal ?? "")}`,
    block("targets", b.targets),
    block("epics", b.epics),
    block("initiatives", b.initiatives),
    ...(b.target ? [`target: ${b.target}`] : ["target:"]),
    `scope: ${q(b.scope ?? "")}`,
    ...(b.forced ? [`forced:\n  reason: ${q(b.forced.reason)}${b.forced.from ? `\n  from: ${q(b.forced.from)}` : ""}`] : []),
  ];
  return `---\n${front.join("\n")}\n---\n\n${prose.trimEnd()}\n`;
}

/** One register line for a row, in the table's own column order. */
export function rowLine(header: string[], r: Omit<MissionRow, "line">): string {
  const v: Record<string, string> = { id: r.id, name: r.name, state: r.state, started: r.started, target: r.target, brief: r.brief };
  return `| ${header.map((h) => (v[h] ?? "").replaceAll("|", "\\|")).join(" | ")} |`;
}

export const REGISTER_INTRO = "# Missions\n\nThe mission register (docs/haystack/missions.md). Exactly one mission is active.\n\n";
export const TABLE_HEADER = `| ${MISSION_COLUMNS.join(" | ")} |\n|${MISSION_COLUMNS.map(() => "---").join("|")}|\n`;

/** The targets of the missions still to be judged (planned or active, or the repository's own brief), each with where it is written (NS-945). */
export async function liveTargets(root: string, config: HaystackConfig): Promise<{ where: string; requirement: string }[]> {
  const m = missionsOf(config);
  if (!m) return [];
  const briefs = m.brief ? [m.brief] : (await readMissionRegister(root, m)).rows.filter((r) => r.state === "planned" || r.state === "active").map((r) => briefOf(m, r));
  const out: { where: string; requirement: string }[] = [];
  for (const path of briefs) {
    if (!path || !existsSync(join(root, path))) continue; // lintMissions says so
    try {
      for (const requirement of parseBrief(await Bun.file(join(root, path)).text()).targets) out.push({ where: path, requirement });
    } catch {
      // A brief that cannot be read says so wherever the mission is asked about.
    }
  }
  return out;
}

/** Lint for the mission register: errors when it cannot be trusted, a warning when nothing is active. Nothing when missions are not configured. */
export async function lintMissions(root: string, config: HaystackConfig): Promise<LintIssue[]> {
  const m = missionsOf(config);
  if (!m) return [];
  const issues: LintIssue[] = [];
  const add = (level: LintIssue["level"], rule: string, message: string, line?: number) => issues.push({ level, where: line ? `${m.register}:${line}` : m.register, rule, message });
  if (m.brief) {
    const own = (path: string, what: string) => void (existsSync(join(root, path)) || issues.push({ level: "error", where: ".haystack [missions]", rule: "mission-brief", message: `${what} ${path} does not exist` }));
    own(m.brief, "brief");
    if (m.asks) own(m.asks, "asks");
    return issues;
  }
  const reg = await readMissionRegister(root, m);
  const seen = new Set<string>();
  for (const r of reg.rows) {
    const id = parseMissionId(r.id);
    if (!id) add("error", "mission-id", `${r.id || "(no id)"} is not a mission id; write m<N>-<phase>-r<k>, for example m1-${m.phases[0]}-r1`, r.line);
    else if (!m.phases.includes(id.phase)) add("error", "mission-phase", `${r.id}: unknown phase "${id.phase}" (phases: ${m.phases.join(", ")})`, r.line);
    if (seen.has(r.id)) add("error", "mission-duplicate", `${r.id} is listed twice`, r.line);
    seen.add(r.id);
    if (!(MISSION_STATES as readonly string[]).includes(r.state)) add("error", "mission-state", `${r.id}: state "${r.state}" is not one of ${MISSION_STATES.join(", ")}`, r.line);
    if (r.name && !NAME.test(r.name)) add("error", "mission-name", `${r.id}: name "${r.name}" is not adjective-animal (lowercase words joined by a hyphen, for example keen-otter)`, r.line);
    const brief = briefOf(m, r);
    if (brief && !existsSync(join(root, brief))) add("error", "mission-brief", `${r.id}: brief ${brief} does not exist`, r.line);
  }
  const active = reg.rows.filter((r) => r.state === "active");
  if (active.length > 1) add("error", "mission-active", `${active.length} missions are active (${active.map((r) => r.id).join(", ")}); exactly one may be`, active[1]!.line);
  if (!active.length) add("warning", "mission-none-active", `no mission is active${reg.exists ? "" : ` (${m.register} does not exist; hs mission new N --apply creates it)`}; set one row's state to active`);
  return issues;
}
