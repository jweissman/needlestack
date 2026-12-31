// The sprint retro (NS-447, NS-448; docs/design/2026-12-10-sprint-retro-and-funnel.md): the report a person would
// otherwise check by hand, computed from what exists (the register's history, notes, landing receipts, the ledger,
// git), the questions, and the record in the sprint file. Answers are never generated here: they come from a person
// or a file. No store of its own.

import { dayOf } from "./calendar.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HaystackConfig, SprintRetroConfig } from "../../../packages/protocol/src/index.ts";
import { facetOf, type HealthConfig } from "./facets.ts";
import { transitions, type RegisterEvent } from "./history.ts";
import { pastOf } from "./item-history.ts";
import { landingHistory } from "./landing-history.ts";
import { latest, read as readLedger } from "./ledger.ts";
import { readNotes } from "./notes.ts";
import { isDelivered } from "./register-item.ts";
import { readRegister, type Item } from "./register.ts";
import { cycle, streamsOf, type Sprint } from "./sprint.ts";
import { gitRaw } from "./git.ts";

export const DEFAULT_QUESTIONS = [
  "What went well?",
  "What went badly?",
  "Are we building it right? (What did our gates miss that someone else found?)",
  "Are we building the right thing? (Who used what we shipped, and what told us?)",
  "What do we change? (One action per line. Each becomes an item or a decision.)",
];

export interface RetroSettings {
  questions: string[];
  /** Closing needs a retro: true unless [sprint.retro] required = false. (cycle needs streams and a sprint file, so a repository that cycles has sprints configured.) */
  required: boolean;
  /** NS-475: "required" means a sprint closes on a release (a v* tag cut from it, its run proven); "optional" (the default) does not ask. */
  release: "required" | "optional";
  support?: string;
}

export function retroConfig(config: HaystackConfig): RetroSettings {
  const r: SprintRetroConfig = config.sprint?.retro ?? {};
  const questions = r.questions?.length ? r.questions.map((q) => String(q).trim()).filter(Boolean) : DEFAULT_QUESTIONS;
  if (r.support !== undefined && !config.support?.[r.support]) throw new Error(`[sprint.retro] support = "${r.support}" is not a declared [support.${r.support}] task`);
  if (r.release !== undefined && r.release !== "required" && r.release !== "optional") throw new Error(`[sprint.retro] release = "${r.release}": expected "required" or "optional"`);
  return { questions, required: r.required !== false, release: r.release ?? "optional", ...(r.support ? { support: r.support } : {}) };
}

// ---- The report ----

export interface Unplanned {
  id: string;
  what: string;
  /** How it came in: "added: REASON", "#hotfix", "#review", "issue #N"; empty when nothing says. */
  how: string[];
}

export interface RetroReport {
  sprint: string;
  window: { from: string; to: string };
  plan: { planned: number; done: string[]; carried: string[]; left: { id: string; why: string }[] };
  unplanned: Unplanned[];
  intake: { opened: number; byKind: Record<string, number>; notesWritten: number; notesUntriaged: number; oldestUntriaged?: string };
  landing: { total: number; byStatus: Record<string, number> };
  evidence: { gates: { capability: string; status: string; at: string; age: string }[]; ratchets: string };
  foundLate: { id: string; what: string; how: string[] }[];
  surface: { commands: number; newSections: string[] | "not measured" };
  decisions: { added: string[]; retroActionsOpen: string[] };
  release: ReleaseFacts;
}

// ---- The release (NS-475) ----

/** A workflow run as the lookup reports it. */
export interface ReleaseRun {
  conclusion: string;
  url: string;
}

/**
 * The named capability that asks GitHub how the release workflow ran for a tag. It returns undefined when it cannot know
 * (no gh, offline, no run found). Injected so tier-0 tests never touch the network; the default shells only `gh run list`.
 */
export type ReleaseRunLookup = (root: string, tag: string, sha: string, at: Date) => ReleaseRun | undefined;

export interface ReleaseFacts {
  /** The commit of the sprint's last landing ("Land ID…: close its register item" on trunk), if the window has one. */
  lastLanding?: string;
  /** The earliest v* tag that contains the last landing; absent when no tag does. */
  tag?: string;
  commit?: string;
  /** The newest v* tag, whether or not it contains the landing. */
  latest?: string;
  /** The tag contains the last landing. */
  contains: boolean;
  /** The release workflow's run for the tag, when known. */
  run: "success" | "unknown" | string;
  url?: string;
  /** Why the run is unknown. */
  why?: string;
  /** Tag cut from the sprint and its run succeeded. */
  proven: boolean;
  /** The command that cuts the release (never a tag pushed by hand). */
  command: string;
}

/** Runs of release.yml that belong to a tag: its own push run, one at its commit, or the dispatch run whose span holds the tag commit's time. */
export function matchRun(runs: { conclusion?: string; status?: string; url: string; headBranch?: string; headSha?: string; createdAt?: string; updatedAt?: string }[], tag: string, sha: string, at: Date): ReleaseRun | undefined {
  const slack = 120_000;
  const mine = runs.filter((r) => r.headBranch === tag || r.headSha === sha || (r.createdAt && r.updatedAt && new Date(r.createdAt).getTime() - slack <= at.getTime() && at.getTime() <= new Date(r.updatedAt).getTime() + slack));
  const best = mine.find((r) => r.conclusion === "success") ?? mine[0];
  return best ? { conclusion: best.conclusion || best.status || "unknown", url: best.url } : undefined;
}

/** The default lookup: `gh run list --workflow release.yml` when gh exists; anything else is "unknown". */
export const ghReleaseRun: ReleaseRunLookup = (root, tag, sha, at) => {
  if (!Bun.which("gh")) return undefined;
  try {
    const r = Bun.spawnSync(["gh", "run", "list", "--workflow", "release.yml", "--limit", "30", "--json", "conclusion,status,url,headBranch,headSha,createdAt,updatedAt"], { cwd: root, stdout: "pipe", stderr: "pipe", timeout: 20_000 });
    if (r.exitCode !== 0) return undefined;
    return matchRun(JSON.parse(r.stdout.toString()), tag, sha, at);
  } catch {
    return undefined;
  }
};

/**
 * When a sprint's day begins and ends. hs writes the day it is where the person is (NS-933), and until then wrote UTC's: a day is the longest of the
 * two, so that an evening's landing is in the sprint that dates it either way (NS-711). The tag that closed the sprint before bounds it exactly.
 */
export const dayStart = (day: string) => new Date(Math.min(Date.parse(`${day}T00:00:00`), Date.parse(`${day}T00:00:00Z`)));
const dayEnd = (day: string) => new Date(Math.max(Date.parse(`${day}T00:00:00`), Date.parse(`${day}T00:00:00Z`)) + DAY);

/** The release cut from a sprint: local git says the tag and whether it holds the last landing; the lookup says how its run ended. */
export function releaseFacts(root: string, window: { from: Date; to?: Date }, lookup: ReleaseRunLookup = ghReleaseRun): ReleaseFacts {
  const tags = (git(root, "tag", "--list", "v*", "--sort=-v:refname") ?? "").split("\n").map((t) => t.trim()).filter((t) => /^v\d/.test(t));
  const latest = tags[0];
  const command = "hs release --apply"; // it works out the version, and refuses while a precondition does not hold
  const log = git(root, "log", "--first-parent", `--since=${window.from.toISOString()}`, ...(window.to ? [`--until=${window.to.toISOString()}`] : []), "--extended-regexp", "--grep=^Land .*: close (its|their) register item", "-1", "--format=%H");
  const lastLanding = log?.trim() || undefined;
  const base = { ...(lastLanding ? { lastLanding } : {}), ...(latest ? { latest } : {}), command };
  // The tag cut from the sprint is the oldest release that holds its last landing.
  const holding = lastLanding ? (git(root, "tag", "--list", "v*", "--contains", lastLanding, "--sort=v:refname") ?? "").split("\n").map((t) => t.trim()).filter((t) => /^v\d/.test(t)) : [];
  const tag = holding[0];
  if (!tag) return { ...base, contains: false, run: "unknown", why: lastLanding ? "no v* tag contains the last landing" : "no landing in the window", proven: false };
  const info = git(root, "log", "-1", "--format=%H%x09%cI", `refs/tags/${tag}^{commit}`)?.trim().split("\t");
  const commit = info?.[0];
  const run = commit ? lookup(root, tag, commit, new Date(info![1]!)) : undefined;
  if (!run) return { ...base, tag, ...(commit ? { commit } : {}), contains: true, run: "unknown", why: "gh unavailable", proven: false };
  return { ...base, tag, ...(commit ? { commit } : {}), contains: true, run: run.conclusion, url: run.url, proven: run.conclusion === "success" };
}

/** One line for the report and for cycle. */
export function describeRelease(f: ReleaseFacts): string {
  if (!f.tag) return `no release cut from this sprint (${f.why}${f.latest ? `; latest tag is ${f.latest}` : ""}). Cut one: ${f.command}`;
  const run = f.run === "unknown" ? "release run: unknown (gh unavailable)" : `release run: ${f.run}${f.url ? ` ${f.url}` : ""}`;
  return `${f.tag} at ${(f.commit ?? "").slice(0, 8)}, contains the last landing${f.lastLanding ? ` ${f.lastLanding.slice(0, 8)}` : ""}; ${run}`;
}

const DAY = 86_400_000;

/** Age in words: "3 h", "2 d". */
export function ageOf(at: string, now: Date): string {
  const ms = now.getTime() - new Date(at).getTime();
  return ms < 0 ? "just now" : ms < 3_600_000 * 48 ? `${Math.max(0, Math.round(ms / 3_600_000))} h` : `${Math.round(ms / DAY)} d`;
}

/** The ids the sprint file lists under "## Added", with the reason each gives ("added 2026-12-11: why"). */
export function addedOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let inAdded = false;
  for (const line of text.split("\n")) {
    if (/^## (Review|Retro)\b/.test(line)) break;
    const h = /^## (\S+)/.exec(line);
    if (h) inAdded = h[1] === "Added";
    const m = inAdded ? /^\s*- \[[ xX]\] \*{0,2}([A-Z][A-Z0-9]*-\d+)\*{0,2}(.*)$/.exec(line) : null;
    if (m) out.set(m[1]!, /added \d{4}-\d{2}-\d{2}:\s*(.+?)\s*$/.exec(m[2]!)?.[1] ?? "no reason given");
  }
  return out;
}

/** How an item came in, other than by the plan. */
export function howCameIn(i: Item, added: Map<string, string>): string[] {
  const how: string[] = [];
  if (added.has(i.id)) how.push(`added: ${added.get(i.id)}`);
  const tags = new Set((i.tags ?? []).map((t) => t.toLowerCase()));
  if (tags.has("hotfix")) how.push("#hotfix");
  if (tags.has("review")) how.push("#review");
  const issue = /\bissues? #(\d+)/i.exec(i.what);
  if (issue) how.push(`issue #${issue[1]}`);
  return how;
}

const git = gitRaw;

const sectionsOf = (text: string) => new Set([...text.matchAll(/^\[([A-Za-z0-9_-]+)[\].]/gm)].map((m) => m[1]!));

export interface ReportInput {
  root: string;
  config: HaystackConfig;
  sprint: Sprint;
  /** How many commands the registry has now (the command layer knows; this module does not import it). */
  commandCount: number;
  now?: Date;
  /** How the release run is looked up (tests inject a fake; the default asks gh). */
  releaseRun?: ReleaseRunLookup;
}

/** Everything the report says, computed. Nothing is written. */
export async function buildReport(inp: ReportInput): Promise<RetroReport> {
  const { root, config, sprint } = inp;
  const now = inp.now ?? new Date();
  const text = readFileSync(join(root, sprint.path), "utf8");
  // NS-462: the window starts at the cycle that opened the sprint (its predecessor's tag), else the sprint file's first commit,
  // else the start date; a closed sprint ends at its own tag. Whole days would count a predecessor's same-day closures.
  const num = Number(sprint.id.slice(2));
  const commitTime = (args: string[]) => { const t = git(root, "log", ...args)?.trim().split("\n").filter(Boolean).at(-1); return t ? new Date(t) : undefined; };
  const cycleAt = num > 1 ? commitTime(["-1", "--format=%cI", `refs/tags/sprint/S-${num - 1}`, "--"]) : undefined;
  const firstCommit = cycleAt ? undefined : commitTime(["--diff-filter=A", "--format=%cI", "--", sprint.path]);
  const startDay = dayStart(sprint.start);
  const cut = cycleAt ?? firstCommit;
  // Never earlier than the start date: a sprint file committed before it opens does not widen the window.
  const from = cut && cut.getTime() > startDay.getTime() ? cut : startDay;
  // A tag's own commit belongs to the sprint it closed; the next sprint starts after it.
  const fromExclusive = from === cut && !!cycleAt;
  const ended = sprint.closed ? commitTime(["-1", "--format=%cI", `refs/tags/sprint/${sprint.id}`, "--"]) : undefined;
  const to = ended ?? (sprint.closed ? dayEnd(sprint.closed) : new Date(Math.max(now.getTime(), from.getTime())));
  const toInclusive = !!ended;
  const inWindow = (at: string) => { const t = new Date(at).getTime(); return (fromExclusive ? t > from.getTime() : t >= from.getTime()) && (toInclusive ? t <= to.getTime() : t < to.getTime()); };
  const items = (await readRegister(root, config.register)).items;
  const byId = new Map(items.map((i) => [i.id, i]));
  const health = (config as { health?: HealthConfig }).health;

  // Plan: as cycle() computes it, over the planned streams (what was added later is unplanned work, below).
  const added = addedOf(text);
  const planned: Sprint = { ...sprint, streams: sprint.streams.filter((s) => s.name !== "Added").map((s) => ({ ...s, ids: s.ids.filter((id) => !added.has(id)) })) };
  const c = cycle(planned, items, [], streamsOf(config), config, { now });
  const plannedIds = new Set(planned.streams.flatMap((s) => s.ids));
  const plan = { planned: plannedIds.size, done: c.done, carried: c.carried, left: c.dropped };

  // The register's history: what opened and what closed in the window.
  const events: RegisterEvent[] = transitions(await pastOf(root, config)).events.filter((e) => inWindow(e.at));
  const closedIds = [...new Set(events.filter((e) => e.to === "closed" && (e.change === "created" || e.change === "state")).map((e) => e.id))];
  const delivered = closedIds.map((id) => byId.get(id)).filter((i): i is Item => !!i && isDelivered(i));
  const unplanned = delivered.filter((i) => !plannedIds.has(i.id) && i.kind !== "initiative").map((i) => ({ id: i.id, what: i.what, how: howCameIn(i, added) }));
  const opened = events.filter((e) => e.change === "created");
  const byKind: Record<string, number> = {};
  for (const e of opened) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;

  const notes = await readNotes(root, config.register ?? {});
  const untriaged = notes.filter((n) => !n.triaged);
  const intake = {
    opened: opened.length,
    byKind,
    notesWritten: notes.filter((n) => inWindow(/T/.test(n.at) ? n.at : `${n.at}T00:00:00Z`)).length,
    notesUntriaged: untriaged.length,
    ...(untriaged.length ? { oldestUntriaged: untriaged.map((n) => dayOf(n.at)).sort()[0] } : {}),
  };

  const receipts = (await landingHistory(root, from)).filter((l) => inWindow(l.at));
  const byStatus: Record<string, number> = {};
  for (const l of receipts) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;

  const gates = [...latest(readLedger(root)).values()]
    .filter((e) => !e.capability.startsWith("register") && e.origin !== "observation")
    .sort((a, b) => b.finished_at.localeCompare(a.finished_at))
    .slice(0, 8)
    .map((e) => ({ capability: e.capability, status: e.status, at: e.finished_at, age: ageOf(e.finished_at, now) }));

  const foundLate = delivered
    .filter((i) => facetOf(i, health) === "defects")
    .map((i) => ({ id: i.id, what: i.what, how: howCameIn(i, new Map()).filter((h) => h === "#review" || h.startsWith("issue")) }))
    .filter((f) => f.how.length);

  // Surface: top-level .haystack sections new since the sprint's start commit.
  let newSections: string[] | "not measured" = "not measured";
  const base = git(root, "rev-list", "-1", `--before=${sprint.start}T00:00:00Z`, "HEAD")?.trim();
  if (base && existsSync(join(root, ".haystack"))) {
    const before = git(root, "show", `${base}:.haystack`);
    if (before !== undefined) {
      const was = sectionsOf(before);
      newSections = [...sectionsOf(readFileSync(join(root, ".haystack"), "utf8"))].filter((s) => !was.has(s)).sort();
    }
  }

  const log = git(root, "log", `--since=${from.toISOString()}`, ...(sprint.closed ? [`--until=${to.toISOString()}`] : []), "--diff-filter=A", "--name-only", "--format=", "--", "docs/decisions/");
  const decided = [...new Set((log ?? "").split("\n").map((l) => l.trim()).filter((l) => /^docs\/decisions\/.+\.md$/.test(l)))].sort();
  const retroOpen = items.filter((i) => (i.tags ?? []).includes("retro") && i.state !== "closed").map((i) => i.id);

  return {
    sprint: sprint.id,
    window: { from: sprint.start, to: sprint.closed ?? dayOf(now) },
    plan,
    unplanned,
    intake,
    landing: { total: receipts.length, byStatus },
    evidence: { gates, ratchets: "not measured here (hs stats shows each ratchet)" },
    foundLate,
    surface: { commands: inp.commandCount, newSections },
    decisions: { added: decided, retroActionsOpen: retroOpen },
    release: releaseFacts(root, { from, ...(sprint.closed ? { to } : {}) }, inp.releaseRun),
  };
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const list = (xs: string[], none = "none") => (xs.length ? xs.join(", ") : none);
const counts = (m: Record<string, number>, none = "none") => (Object.keys(m).length ? Object.entries(m).map(([k, n]) => `${n} ${k}`).join(", ") : none);

/** The report as the Markdown table the sprint file keeps (docs/sprints/S-6.md is the model). */
export function renderReport(r: RetroReport): string {
  const row = (k: string, v: string) => `| ${k} | ${cell(v)} |`;
  return [
    "| | |",
    "| --- | --- |",
    row("plan", `${r.plan.done.length} of ${r.plan.planned} done (${list(r.plan.done)}) · carried ${list(r.plan.carried)} · left ${list(r.plan.left.map((d) => `${d.id} (${d.why})`))}`),
    row("unplanned", r.unplanned.length ? `${r.unplanned.length} closed that the plan did not list: ${r.unplanned.map((u) => `${u.id} (${u.how.length ? u.how.join("; ") : "no way in recorded"})`).join(", ")}` : "none closed outside the plan"),
    row("intake", `${r.intake.opened} opened in the window (${counts(r.intake.byKind)}). ${r.intake.notesWritten} notes written; ${r.intake.notesUntriaged} untriaged${r.intake.oldestUntriaged ? `, the oldest from ${r.intake.oldestUntriaged}` : ""}.`),
    row("landing", `${r.landing.total} landing receipts in the window (${counts(r.landing.byStatus)}).`),
    row("evidence", `${r.evidence.gates.length ? r.evidence.gates.map((g) => `${g.capability} ${g.status}, ${g.age} old`).join("; ") : "no receipts in this clone's ledger"}. Ratchets: ${r.evidence.ratchets}.`),
    row("found late", r.foundLate.length ? `${r.foundLate.length} defects closed that came from outside: ${r.foundLate.map((f) => `${f.id} (${f.how.join("; ")})`).join(", ")}` : "none closed (no #review or issue-cited defects)"),
    row("surface", `${r.surface.commands} commands in the registry now. New .haystack sections since the sprint's start: ${r.surface.newSections === "not measured" ? "not measured (no commit before the start)" : list(r.surface.newSections)}.`),
    row("decisions", `${r.decisions.added.length ? `records added: ${r.decisions.added.map((d) => d.replace(/^docs\/decisions\//, "")).join(", ")}` : "no decision records added"}. Retro actions still open: ${list(r.decisions.retroActionsOpen)}.`),
    ...(r.release ? [row("release", describeRelease(r.release))] : []),
  ].join("\n");
}

// ---- Answers ----

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
/** A heading names a question by its whole text, or by its first sentence (up to the first "?"). */
const names = (heading: string, q: string) => norm(heading) === norm(q) || (q.includes("?") && norm(heading) === norm(q.slice(0, q.indexOf("?") + 1)));

/**
 * The answers file's sections, each under a heading (`##` to `####`) that names a question. A `##` that names none is an error, and so is
 * text before the first question, a `# title` aside: an answer is never dropped quietly (NS-684). A deeper heading that names none is part of its answer.
 */
export function parseAnswers(text: string, questions: string[]): Map<string, string> {
  const out = new Map<string, string>();
  let cur: string | undefined;
  let body: string[] = [];
  const flush = () => { if (cur !== undefined) out.set(cur, body.join("\n").trim()); };
  const refuse = (what: string) => new Error(`the answers file has ${what}. The questions are:\n${questions.map((x) => `  ## ${x}`).join("\n")}`);
  for (const line of text.split("\n")) {
    const h = /^(#{2,4}) (.+?)\s*$/.exec(line);
    const q = h && questions.find((x) => names(h[2]!, x));
    if (h?.[1] === "##" && !q) throw refuse(`a section "${h[2]}" that is not a question`);
    if (q) {
      flush();
      cur = q;
      body = [];
    } else if (cur !== undefined) body.push(line);
    else if (line.trim() && !/^# /.test(line)) throw refuse(`text under no question: "${line.trim().slice(0, 60)}"`);
  }
  flush();
  return out;
}

export const NO_ANSWER = "(no answer)";
export const answerOf = (answers: Map<string, string>, q: string) => answers.get(q)?.trim() || NO_ANSWER;

/**
 * The actions an answer lists, one per line (NS-527). Bulleted lines ("- ", "* ") are the actions when there are any;
 * an answer with no bullets is one action per non-empty line, as the question says.
 */
export function actionsOf(answer: string): string[] {
  const lines = answer.split("\n").map((l) => l.trimEnd());
  const bullet = lines.filter((l) => /^[-*] /.test(l) && l.slice(2).trim()).map((l) => l.slice(2).trim());
  if (bullet.length) return bullet;
  return lines.filter((l) => l.trim()).map((l) => l.trim().replace(/^(?:\d+[.)]|[-*])\s+/, ""));
}

/** The register item an action already has: an item whose text is the action's (tag aside), or one the action names last, as "(NS-516)". */
export function itemFor(action: string, items: { id: string; what: string }[]): string | undefined {
  const norm = (t: string) => t.replace(/(^|\s)#retro\b/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  const same = items.find((i) => norm(i.what) === norm(action));
  if (same) return same.id;
  const cited = /\(([A-Za-z]+-\d+)\)[.;]?\s*$/.exec(action.replace(/(^|\s)#retro\b/g, "").trim())?.[1];
  return cited ? items.find((i) => i.id.toLowerCase() === cited.toLowerCase())?.id : undefined;
}

/**
 * Asks each question on a terminal. An answer is the lines up to an empty one; `read` gives a line, or null at the end.
 * (Injected so a test need not be a terminal.)
 */
export async function ask(questions: string[], read: () => Promise<string | null>, say: (s: string) => void): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const q of questions) {
    say(`\n${q}\n(finish with an empty line)`);
    const lines: string[] = [];
    for (let l = await read(); l !== null && l.trim() !== ""; l = await read()) lines.push(l);
    out.set(q, lines.join("\n"));
  }
  return out;
}

// ---- The record ----

export function renderRetro(o: { report: RetroReport; questions: string[]; answers: Map<string, string>; who: string; day: string; also?: string }): string {
  return [
    "",
    "## Retro",
    "",
    `_Run by ${o.who} on ${o.day}._`,
    "",
    "### Report",
    "",
    renderReport(o.report),
    "",
    ...o.questions.flatMap((q) => [`### ${q}`, "", answerOf(o.answers, q), ""]),
    ...(o.also ? ["### Also", "", o.also, ""] : []),
  ].join("\n");
}

export interface RetroState {
  /** The sprint file has a Retro section that answers every question, or says it closed without one. */
  ok: boolean;
  present: boolean;
  waived: boolean;
  missing: string[];
}

/** What a sprint file's `## Retro` holds, against the configured questions (NS-448). */
export function retroState(text: string, questions: string[]): RetroState {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^## Retro\s*$/.test(l));
  if (at < 0) return { ok: false, present: false, waived: false, missing: questions };
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  const body = lines.slice(at + 1, end < 0 ? undefined : end);
  if (body.some((l) => /^_Closed without a retro:/.test(l))) return { ok: true, present: true, waived: true, missing: [] };
  const heads = body.filter((l) => /^### /.test(l)).map((l) => l.slice(4).trim());
  const missing = questions.filter((q) => !heads.some((h) => norm(h) === norm(q)));
  return { ok: !missing.length, present: true, waived: false, missing };
}

export const waiver = (reason: string) => `\n## Retro\n\n_Closed without a retro: ${reason}_\n`;
