// hs release (NS-499): what the next release would hold, the version its semantics give, and every precondition
// release.yml checks. Reads only; the one thing it can do is dispatch release.yml, as the named capability `dispatchRelease`.

import { dayOf, daysBetween } from "./calendar.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { missionsOf, readMissionRegister } from "./mission-register.ts";
import { addUnder, currentSprint, type Sprint } from "./sprint.ts";
import { retroConfig, retroState } from "./sprint-retro.ts";
import { expandSources, readRegister, type Item } from "./register.ts";
import { isDelivered } from "./register-item.ts";
import { normalize, parseRegister } from "./register-parse.ts";

export const RELEASE_SCHEMA = 1;
export const GROUPS = ["enhancements", "fixes", "friction", "other"] as const;
export type GroupName = (typeof GROUPS)[number];
export const GROUP_TITLE: Record<GroupName, string> = { enhancements: "Enhancements", fixes: "Fixes", friction: "Friction", other: "Other" };
export type Groups = Record<GroupName, string[]>;

export interface Precondition {
  name: string;
  /** true holds, false fails, null is unknown or skipped (not a pass: --apply refuses it). */
  ok: boolean | null;
  detail: string;
  /** false: this repository has no such thing (no [gate.release]), so it neither blocks nor counts as unknown. */
  applies?: false;
  /** Holds, but by exception (a hotfix): shown with "!". */
  warn?: true;
}
export interface Plan {
  schema: number;
  version: string;
  last: string | null;
  why: string;
  groups: Groups;
  preconditions: Precondition[];
  /** NS-511: an out-of-cycle release, to be recorded under ## Hotfixes in this sprint file with --apply. */
  hotfix?: { sprint: string; id: string; reason: string };
}
export const RELEASE_WORKFLOW = ".github/workflows/release.yml";
const blocks = (c: Precondition) => c.ok !== true && c.applies !== false;

/** The gh calls, by name: the only ways this command touches GitHub. Injected so tests never reach the network. */
export interface Gh {
  /** main's CI (haystack.yml, push) at a commit. */
  ciAt(sha: string): Promise<{ state: "success" | "failure" | "running" | "none" | "unknown"; detail: string }>;
  /** The last release workflow run. */
  lastRun(): Promise<{ state: string; url?: string } | undefined | "unknown">;
  /** Dispatch release.yml with its version, and a summary only when one is given (NS-533: a long one got HTTP 500). */
  dispatchRelease(version: string, summary?: string): Promise<{ ok: boolean; detail: string }>;
}

function run(cmd: string[], cwd: string, timeout?: number): { code: number; out: string; err: string } | undefined {
  try {
    const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", maxBuffer: 16 * 1024 * 1024, timeout });
    if (r.exitedDueToTimeout) return { code: 124, out: "", err: `${cmd[0]} did not answer in ${timeout! / 1000} s` };
    return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() };
  } catch {
    return undefined;
  }
}
const git = (root: string, ...a: string[]) => run(["git", ...a], root) ?? { code: 127, out: "", err: "git is missing" };

/** HAYSTACK_OFFLINE=1: no network lookups (tier-0 tests set it in test/setup.ts). */
export const offline = (env: Record<string, string | undefined> = process.env) => env.HAYSTACK_OFFLINE === "1";

/** The real gh, run from the repository. A missing or offline gh is "unknown", never a thrown error. */
export function realGh(root: string): Gh {
  const gh = (...a: string[]) => run(["gh", ...a], root, 60_000);
  return {
    async ciAt(sha) {
      if (offline()) return { state: "unknown", detail: "not checked (offline)" };
      const r = gh("run", "list", "--workflow", "haystack.yml", "--commit", sha, "--event", "push", "--limit", "1", "--json", "databaseId,status,conclusion");
      if (!r || r.code !== 0) return { state: "unknown", detail: r ? `gh could not say (${r.err.split("\n")[0] || `exit ${r.code}`})` : "gh is not installed" };
      let rows: { databaseId: number; status: string; conclusion: string }[] = [];
      try {
        rows = JSON.parse(r.out || "[]");
      } catch {
        return { state: "unknown", detail: "gh answered something unreadable" };
      }
      const row = rows[0];
      const short = sha.slice(0, 7);
      if (!row) return { state: "none", detail: `haystack CI never ran at ${short}: push it, or release a commit whose CI passed` };
      if (row.status !== "completed") return { state: "running", detail: `haystack CI at ${short} is still running (the workflow waits for it)` };
      return row.conclusion === "success" ? { state: "success", detail: `haystack CI passed at ${short}` } : { state: "failure", detail: `haystack CI at ${short} concluded '${row.conclusion}' (run ${row.databaseId})` };
    },
    async lastRun() {
      if (offline()) return "unknown";
      const r = gh("run", "list", "--workflow", "release.yml", "--limit", "1", "--json", "status,conclusion,url");
      if (!r || r.code !== 0) return "unknown";
      try {
        const row = (JSON.parse(r.out || "[]") as { status: string; conclusion: string; url: string }[])[0];
        return row && { state: row.status === "completed" ? row.conclusion || "completed" : row.status, url: row.url };
      } catch {
        return "unknown";
      }
    },
    async dispatchRelease(version, summary) {
      const r = gh("workflow", "run", "release.yml", "-f", `version=${version}`, ...(summary?.trim() ? ["-f", `summary=${summary.trim()}`] : []));
      return r ? { ok: r.code === 0, detail: r.code === 0 ? r.out || "dispatched" : r.err || `gh exited ${r.code}` } : { ok: false, detail: "gh is not installed" };
    },
  };
}

/** Why a gate failed, from what it printed: each rule that fails with the line under it. Its progress, on stderr, is the answer only where it printed nothing else. */
export function gateSaid(out: string, err: string): string {
  const lines = out.split("\n");
  const rules = lines.flatMap((l, i) => (/^ +✗ /.test(l) ? [[l.trim().slice(2), /^ {4,}\S/.test(lines[i + 1] ?? "") ? lines[i + 1]!.trim() : ""].filter(Boolean).join(": ")] : []));
  const last = (t: string) => t.trim().split("\n").at(-1)!.trim();
  return rules.length ? rules.slice(0, 3).join("; ") + (rules.length > 3 ? `; and ${rules.length - 3} more` : "") : (last(out) || last(err)).slice(0, 160);
}

// ---- versions and tags ----

const SEMVER = /^\d+\.\d+\.\d+$/;
const parts = (v: string) => v.split(".").map(Number) as [number, number, number];
export function newer(next: string, current: string): boolean {
  if (!SEMVER.test(next) || !SEMVER.test(current)) return false;
  const [a, b] = [parts(next), parts(current)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}
export function lastTag(root: string): string | null {
  const tags = git(root, "tag", "--list", "v[0-9]*").out.split("\n").map((t) => t.trim()).filter((t) => SEMVER.test(t.slice(1)));
  tags.sort((a, b) => (newer(a.slice(1), b.slice(1)) ? 1 : newer(b.slice(1), a.slice(1)) ? -1 : 0));
  return tags.at(-1) ?? null;
}
/** An item that changes what an adopter's scripts read, by its tag in the register (NS-868). */
export const breaks = (i: { what: string }): boolean => /(?:^|\s)#breaks\b/.test(i.what);

/** A sprint is a patch; a mission's close is a minor, and so is a release with an item tagged #breaks. */
export function nextVersion(last: string | null, minorDue: boolean): string {
  if (!last) return "0.1.0";
  const [major, minor, patch] = parts(last.replace(/^v/, ""));
  return minorDue ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

// ---- what closed since the tag ----

export function groupOf(kind: string): GroupName {
  return kind === "requirement" || kind === "feature" ? "enhancements" : kind === "defect" ? "fixes" : kind === "friction" ? "friction" : "other";
}
/** The register's words, trimmed at a word boundary when long. */
export function trim(text: string, max = 110): string {
  // A pointer to a design note, "(docs/design/… §3)", and a tag, "#found-owner", are for the register's reader, not the release's.
  const one = text.replace(/\s*\((?:see )?docs\/[^)]*\)/g, "").replace(/\s+#[a-z][\w-]*(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), Math.floor(max / 2))).replace(/[\s,;:(–—-]+$/, "")}…`;
}
const byId = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Items closed (delivered) now that were not closed at the tag, or did not exist then. */
export async function closedSince(root: string, config: HaystackConfig, tag: string | null): Promise<Item[]> {
  const now = (await readRegister(root, config.register)).items.filter(isDelivered);
  if (!tag) return now;
  const sources = expandSources(root, config.register?.sources).filter((s) => !s.startsWith("provider:"));
  const rows = sources.flatMap((s) => {
    const shown = git(root, "show", `${tag}:${s}`);
    return shown.code === 0 ? parseRegister(shown.out, s) : [];
  });
  const then = new Set(normalize(rows, config.register).items.filter((i) => i.state === "closed").map((i) => i.id));
  return now.filter((i) => !then.has(i.id));
}

export function grouped(items: Item[]): Groups {
  const out: Groups = { enhancements: [], fixes: [], friction: [], other: [] };
  for (const i of [...items].sort((a, b) => byId(a.id, b.id))) out[groupOf(i.kind)].push(`${i.id}: ${trim(i.what)}`);
  return out;
}

/** A mission is done now that was not at the tag. Without missions configured, none closed. */
export async function missionClosedSince(root: string, config: HaystackConfig, tag: string | null): Promise<string[]> {
  const m = missionsOf(config);
  if (!m) return [];
  const now = (await readMissionRegister(root, m)).rows.filter((r) => r.state === "done");
  const shown = tag ? git(root, "show", `${tag}:${m.register}`) : undefined;
  const then = new Set(shown && shown.code === 0 ? parseRegister(shown.out, m.register).filter((r) => !r.shape && r.cells.id && (r.cells.state ?? "").trim().toLowerCase() === "done").map((r) => r.cells.id!.trim()) : []);
  return now.filter((r) => !then.has(r.id)).map((r) => r.id);
}

/** The grouped notes: what hs release shows, and what release.yml writes from the register itself (NS-533). */
export function notesOf(groups: Groups): string {
  const out: string[] = [];
  for (const g of GROUPS) if (groups[g].length) out.push(`### ${GROUP_TITLE[g]}`, "", ...groups[g].map((l) => `- ${l}`), "");
  return out.join("\n").trim();
}

// ---- the plan ----

export interface PlanOptions {
  version?: string;
  /** Run the release gate (--gate, and always for --apply); otherwise it is shown as not run. */
  gate?: boolean;
  /** NS-511: an out-of-cycle release (needs a reason). */
  hotfix?: boolean;
  reason?: string;
  now?: Date;
  gh: Gh;
  /** Runs `hs gate release`. Injected so tests never run the suite. */
  runGate: () => Promise<{ ok: boolean; detail: string }>;
}


/** NS-511: a release closes a sprint. The running sprint and its state as a precondition. */
export function sprintCheck(root: string, config: HaystackConfig, o: { hotfix?: boolean; reason?: string; now?: Date }): { check: Precondition; hotfix?: Plan["hotfix"] } {
  const name = "the sprint";
  if (!config.sprint) return { check: { name, ok: null, applies: false, detail: "does not apply (no [sprint])" } };
  const reason = (o.reason ?? "").replace(/\s+/g, " ").trim();
  const now = o.now ?? new Date();
  const s: Sprint | undefined = currentSprint(root, config, now);
  if (o.hotfix && !reason) return { check: { name, ok: false, detail: "--hotfix needs --reason R: why this release is out of the sprint's cycle" } };
  if (!s) {
    return { check: o.hotfix ? { name, ok: true, warn: true, detail: `a hotfix, with no sprint running: ${reason}` } : { name, ok: true, detail: "no sprint is running, so this release closes none" } };
  }
  if (o.hotfix) return { check: { name, ok: true, warn: true, detail: `a hotfix during ${s.id}: ${reason}` }, hotfix: { sprint: s.path, id: s.id, reason } };
  const rc = retroConfig(config);
  const retro = retroState(readFileSync(join(root, s.path), "utf8"), rc.questions);
  if (!rc.required || retro.ok) return { check: { name, ok: true, detail: rc.required ? `${s.id}'s retro is recorded; this release closes it` : `${s.id}'s retro is not required; this release closes it` } };
  const today = daysBetween(s.start, dayOf(now)) + 1;
  const total = daysBetween(s.start, s.end) + 1;
  return { check: { name, ok: false, detail: `${s.id} is on day ${today} of ${total} and its retro is not recorded: a release closes a sprint (hs sprint retro --apply first), or --hotfix --reason R` } };
}

/** The sprint text with a "## Hotfixes" row: date, version, reason. */
export const addHotfix = (text: string, day: string, version: string, reason: string): string =>
  addUnder(text, "Hotfixes", "Out-of-cycle releases, each with the date, version and why.", [`- ${day}: v${version}: ${reason.replace(/\s+/g, " ").trim()}`]);

/** Records the hotfix in the sprint file (not committed: the person commits, like other sprint writes). */
export function recordHotfix(root: string, p: Plan, now = new Date()): string | undefined {
  if (!p.hotfix) return undefined;
  const file = join(root, p.hotfix.sprint);
  writeFileSync(file, addHotfix(readFileSync(file, "utf8"), dayOf(now), p.version, p.hotfix.reason));
  return p.hotfix.sprint;
}

export async function plan(root: string, config: HaystackConfig, o: PlanOptions): Promise<Plan> {
  const last = lastTag(root);
  const closed = await closedSince(root, config, last);
  const missions = await missionClosedSince(root, config, last);
  const breaking = closed.filter(breaks).map((i) => i.id).sort(byId);
  const version = o.version ?? nextVersion(last, missions.length > 0 || breaking.length > 0);
  const why = o.version ? "named with --version" : !last ? "no release yet" : missions.length ? `mission ${missions.join(", ")} closed since ${last}: a minor` : breaking.length ? `${breaking.join(", ")} tagged #breaks since ${last}: a minor` : `a sprint since ${last}: a patch`;
  const pre: Precondition[] = [];

  const trunk = git(root, "rev-parse", "--verify", "--quiet", "refs/heads/main").code === 0 ? "main" : "HEAD";
  const sha = git(root, "rev-parse", trunk).out;
  const ci = sha ? await o.gh.ciAt(sha) : { state: "unknown" as const, detail: "no commit to look up" };
  pre.push({ name: "main's CI", ok: ci.state === "success" || ci.state === "running" ? true : ci.state === "unknown" ? null : false, detail: ci.detail });

  const pkg = await Bun.file(`${root}/package.json`).json().then((j: { version?: string }) => j.version, () => undefined);
  const floor = [last?.slice(1), pkg].filter((v): v is string => !!v && SEMVER.test(v));
  const stale = floor.find((v) => !newer(version, v));
  pre.push({
    name: "the version",
    ok: SEMVER.test(version) && !stale,
    detail: !SEMVER.test(version) ? `${version} is not MAJOR.MINOR.PATCH` : stale ? `${version} is not newer than ${stale}` : `${version} is newer than ${floor.length ? [...new Set(floor)].join(", ") : "anything released"}`,
  });

  const taken = git(root, "rev-parse", "-q", "--verify", `refs/tags/v${version}`).code === 0;
  pre.push({ name: "the tag", ok: !taken, detail: taken ? `v${version} exists, and a tag is never moved: release the next version` : `v${version} is free` });

  if (!config.gate?.release) pre.push({ name: "the release gate", ok: null, applies: false, detail: "does not apply: no [gate.release] in .haystack" });
  else if (!o.gate) pre.push({ name: "the release gate", ok: null, detail: "not run (hs release --gate, or --apply runs it)" });
  else {
    const g = await o.runGate();
    pre.push({ name: "the release gate", ok: g.ok, detail: g.detail });
  }

  const sp = sprintCheck(root, config, o);
  pre.push(sp.check);

  const wf = existsSync(`${root}/${RELEASE_WORKFLOW}`);
  pre.push({ name: "the release workflow", ok: wf, detail: wf ? `${RELEASE_WORKFLOW} exists` : `no release workflow (${RELEASE_WORKFLOW}): hs release --apply cannot dispatch here` });
  return { schema: RELEASE_SCHEMA, version, last, why, groups: grouped(closed), preconditions: pre, ...(sp.hotfix ? { hotfix: sp.hotfix } : {}) };
}

const CAP = 15;
const EXAMPLES = 5;

export function render(p: Plan, o: { all?: boolean } = {}): string {
  const n = GROUPS.reduce((s, g) => s + p.groups[g].length, 0);
  const out = [`release v${p.version}  (${p.why})`];
  if (!p.last && !o.all) {
    // No release yet: the whole history is not the release's notes. Counts, a few examples, and --all.
    const by = GROUPS.filter((g) => p.groups[g].length).map((g) => `${p.groups[g].length} ${GROUP_TITLE[g].toLowerCase()}`);
    out.push(`  no release yet: the first release would include ${n} closed items${n ? ` (by kind: ${by.join(", ")})` : ""}`);
    for (const g of GROUPS) {
      const l = p.groups[g];
      if (!l.length) continue;
      out.push("", `${GROUP_TITLE[g]} (${l.length})`, ...l.slice(0, EXAMPLES).map((x) => `  ${x}`));
      if (l.length > EXAMPLES) out.push(`  … and ${l.length - EXAMPLES} more (hs release --all)`);
    }
  } else {
    out.push(`  ${n} closed since ${p.last ?? "the start"}`);
    for (const g of GROUPS) {
      const l = p.groups[g];
      if (!l.length) continue;
      const shown = o.all || l.length <= CAP ? l : l.slice(0, CAP);
      out.push("", `${GROUP_TITLE[g]} (${l.length})`, ...shown.map((x) => `  ${x}`));
      if (shown.length < l.length) out.push(`  … and ${l.length - shown.length} more (hs release --all)`);
    }
  }
  out.push("", "Before it goes");
  for (const c of p.preconditions) out.push(`  ${c.applies === false ? "-" : c.warn ? "!" : c.ok === true ? "✓" : c.ok === false ? "✗" : "?"} ${c.name}: ${c.detail}`);
  const bad = p.preconditions.filter(blocks);
  out.push("", bad.length ? `not ready: ${bad.length} ${bad.length === 1 ? "check does" : "checks do"} not hold (${bad.map((c) => c.name).join(", ")})` : "ready: hs release --apply dispatches release.yml");
  return out.join("\n");
}

/** Dispatches release.yml when every precondition holds; otherwise says what blocks it and dispatches nothing. */
export async function apply(p: Plan, gh: Gh): Promise<{ ok: boolean; message: string }> {
  const noWf = p.preconditions.find((c) => c.name === "the release workflow" && c.ok === false);
  if (noWf) return { ok: false, message: `refused: ${noWf.detail}` };
  const bad = p.preconditions.filter(blocks);
  if (bad.length) return { ok: false, message: `refused: ${bad.map((c) => `${c.name} (${c.ok === null ? "not confirmed" : "fails"}: ${c.detail})`).join("; ")}` };
  // NS-533: no summary is sent; release.yml groups what closed itself (scripts/release.ts), the same notesOf.
  const r = await gh.dispatchRelease(p.version);
  return r.ok ? { ok: true, message: `dispatched release.yml for v${p.version}; hs release status follows it` } : { ok: false, message: `gh workflow run failed: ${r.detail}` };
}

export async function status(root: string, gh: Gh): Promise<{ tag: string | null; run: { state: string; url?: string } | null | "unknown" }> {
  const run = await gh.lastRun();
  return { tag: lastTag(root), run: run === undefined ? null : run };
}
export function renderStatus(s: Awaited<ReturnType<typeof status>>): string {
  const run = s.run === "unknown" ? "the last release run: unknown (gh is missing or offline)" : s.run ? `the last release run: ${s.run.state}${s.run.url ? ` ${s.run.url}` : ""}` : "no release run yet";
  return `${run}\nlatest tag: ${s.tag ?? "none"}`;
}
