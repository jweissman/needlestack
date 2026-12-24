// Landing, rung 0 (docs/design/2026-12-01-haystack-owns-the-work.md): stack
// lanes on the trunk in a scratch integration worktree with the configured
// strategy, run the landing gate once over the batch, and move the trunk only
// if it passes. A failed batch is bisected (NS-26): split it in half, gate each
// half, recurse to the culprit change or changes, and land the rest.
// Deterministic, local, trunk-based; every landing leaves a receipt in
// <git common dir>/haystack/landings/.

import { selfArgv } from "./self.ts";
import type { Excuses, Flake } from "./flakes.ts";
import { entering } from "./observation.ts";
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { makers, matching } from "./generated.ts";
import { madeBy, mergeRuleFault, readHaystackConfig, type Gate } from "../../../packages/protocol/src/index.ts";
import { prepareWorktree } from "./worktree.ts";
import { slotWaited } from "./slots.ts";
import { boundaryLoosening, type BoundaryConfig } from "./boundaries.ts";
import type { RunContext } from "./execute.ts";
import { expandSources, planSetState, readRegister, type Item } from "./register.ts";
import { allCapabilities, parseAtlas } from "./atlas.ts";
import type { AtlasPin } from "./pin-syntax.ts";
import { failureLines, failuresOf, verdictWords } from "./anatomy.ts";
import { crossedBounds, DEFAULT_VERIFY, gates, runGate, type GateResult } from "./gate.ts";
import { measureTime, readings } from "./measure.ts";
import { addedIds, judgeIds, readLeases } from "./leases.ts";
import { commonDir, markLanded, readLanes, type LandedMark } from "./lanes.ts";
import { gitOk, gitRaw, gitStrict, gitText } from "./git.ts";

const trunkGates = new Map<string, GateResult>();
/** A suite with more failed files than this is asked of trunk whole. */
const MOST_ASKED = 10;

export type Strategy = "rebase-ff" | "squash" | "merge";
export const STRATEGIES: Strategy[] = ["rebase-ff", "squash", "merge"];

export interface Change {
  /** What was asked for: a lane id or a branch name. */
  name: string;
  branch: string;
  item?: string;
  /** The lane's id, when the change is a lane. */
  lane?: string;
}

export interface ChangeResult extends Change {
  status: "stacked" | "conflict" | "empty" | "deferred" | "culprit";
  commits: number;
  /** The change's branch tip when it was stacked. */
  tip?: string;
  detail?: string;
}

export interface Landing {
  id: string;
  at: string;
  trunk: string;
  strategy: Strategy;
  /** Trunk before, and the integration head that lands (or the failed batch's, if nothing does). */
  from: string;
  head: string;
  /** The gate over what lands, else over the failed batch. */
  gate?: GateResult;
  /** How many times the gate ran: 1, plus the bisect's trials. */
  gateRuns: number;
  /** NS-623: the gate failed with every test timing out (a stalled machine) and ran again; what the first run printed. */
  stalled?: string[];
  /** NS-656: tests that failed in the gate's suite and passed when their file ran alone. The landing did not fail for them. */
  flakes?: Flake[];
  /** NS-612: where the time went, in ms: waiting for the machine slot, stacking and preparing the candidate up to the first gate attempt, and each gate attempt (stall retries and bisect trials included). */
  timing?: { slotMs: number; candidateMs: number; gateMs: number[] };
  status: "landed" | "dry-run" | "gate-failed" | "setup-failed" | "config-refused" | "reverts-refused" | "refused" | "lease-refused" | "nothing-to-land" | "ff-failed";
  changes: ChangeResult[];
  /** Register items closed on trunk: set only after trunk actually moved (NS-422). Empty unless status is landed. */
  closed: string[];
  /** Register items the candidate closes: staged in the judged head, not yet on trunk unless status is landed (NS-397, NS-422). */
  proposed: string[];
  /**
   * NS-604: trunk moved while the batch was gated. `kept`: the moved commits touched nothing the gate reads, so the gated batch was rebased onto
   * the new trunk and landed without gating again (`gated` is the head the gate judged); `regated`: they might have, so the batch was stacked
   * and gated again on the new trunk (this landing's gate is that second one).
   */
  rebased?: { how: "kept" | "regated"; from: string; onto: string; gated?: string; moved: string[] };
  /** The revision the gate judged. It equals head: what is published is what was judged (NS-397). */
  judged?: string;
  /** Ids a stacked commit subject led with that the register does not have (NS-419): ignored, and said. Also "ID stays open: no commit leads with it" for a lane's --item no subject led with (NS-526). */
  warnings?: string[];
  /** Item ids a stacked change added to the register that sit inside another lane's live id lease (NS-438): status lease-refused. */
  leaseRefusals?: string[];
  /** Ids a lane added outside the lease it holds (NS-438): said, not refused. */
  leaseWarnings?: string[];
  /** NS-557: how the integration worktree was prepared before the gate ([land] link and setup, else [adopt]'s): the progress line, its time, and on failure the step and its output tail. */
  prepare?: { line: string; ms: number; ok: boolean; problem?: string[] };
  /** NS-601: the batch failed its gate and trunk alone fails it too: no bisect ran, no branch is blamed. */
  trunkGate?: GateResult;
  /** Set when status is ff-failed: why trunk did not move (NS-408). */
  failure?: string;
  /** Present when the batch changes .haystack (NS-388): what it did to the landing gate, and who accepted a loosening. */
  config?: ConfigChange;
  /** NS-459: the batch changes hs's own code and .haystack, and the gate ran with the trunk's hs, which may not understand the batch's config; the command that judges it with the batch's own hs. */
  selfJudged?: { files: string[]; command: string };
  /** A dry run only: lanes whose working copy has uncommitted changes. They do not land, so the prediction leaves them out (NS-451). */
  uncommitted?: { name: string; files: string[] }[];
  /** NS-400: lanes whose base is behind trunk changes to files the lane also changes; said, never a refusal. */
  behind?: { name: string; base: string; files: string[]; commits: string[] }[];
  /** NS-559: files the batch deletes that trunk touched within `days` days; refused unless `allowed` (a person named it, with why). */
  reverts?: { files: string[]; days: number; allowed?: { reason: string } };
  /** NS-762: bounds only the release gate holds that the batch crosses, among those cheap enough to look at. Warnings. */
  bounds?: string[];
  /** NS-564: the items that name a test file this landing changed, to be read again. */
  again?: Citing[];
  /** NS-639: a dry run that met refusals before the gate: every one, each with what clears it. The gate was not run, so it may find more. */
  refusals?: string[];
  /** Set on a dry run: a prediction, which leaves nothing behind. */
  dryRun?: boolean;
  /** Where the receipt was written; empty for a dry run, which leaves nothing behind (NS-451). */
  receipt: string;
}

/**
 * What a batch that changes .haystack does to the landing gate (NS-388). The gate that runs is the integration
 * head's; trunk's is the baseline a lane may not quietly loosen. Loosening is: a requirement trunk's gate has that
 * the batch's gate lacks (removed), or one both have whose definition the batch changed or deleted (changed).
 * New requirements, and new entries in a ratchet, boundary, measure or support table, tighten and need no flag.
 */
export interface ConfigChange {
  /** The .haystack diff, trunk to integration head. */
  diff: string;
  removed: string[];
  changed: string[];
  added: string[];
  /** Baseline files (ratchets, boundaries, the census) whose bar the batch lowered or whose entries it dropped (NS-403): each says which and by how much. */
  baselines?: string[];
  /** Removed and changed, and the baselines lowered: what makes this batch need --accept-config. */
  loosened: string[];
  /** Set when a person passed --accept-config. */
  accepted?: { by: string; at: string; reason?: string };
}

export interface LandOptions {
  into?: string;
  strategy?: string;
  dryRun?: boolean;
  /** A person approves what the batch's .haystack change loosens in the landing gate (NS-388). */
  acceptConfig?: boolean;
  /** Why, kept with the acceptance. */
  acceptReason?: string;
  /** NS-559: a person names the recent trunk files this batch deletes, with why. */
  allowReverts?: string;
  /** Test seam (NS-459): the directory taken as the running hs's own source. Defaults to this module's app directory. */
  ownSource?: string;
  /** NS-604: set on the one regate after trunk moved during a gate; a second move is then a stop. */
  regated?: { from: string; onto: string; moved: string[] };
}

/** NS-559: files `head` deletes (not renames) relative to `from` that trunk touched in the last `days` days. */
export function revertedFiles(root: string, from: string, head: string, days: number): string[] {
  if (!(days > 0)) return [];
  const gone = gitStrict(root, "diff", "--name-only", "--diff-filter=D", from, head).split("\n").filter(Boolean);
  if (!gone.length) return [];
  const recent = new Set(gitStrict(root, "log", `--since=${days}.days.ago`, "--no-renames", "--format=", "--name-only", from).split("\n").filter(Boolean));
  return gone.filter((f) => recent.has(f));
}

const git = (cwd: string, ...args: string[]) => gitStrict(cwd, ...args).trim();
const ok = gitOk;

/** A lane id (or its register item), else a local branch; a clone lane's commits are fetched home first. */
export async function findChange(root: string, name: string): Promise<Change | undefined> {
  const lane = (await readLanes(root)).find((l) => l.id === name || l.item === name);
  if (lane) {
    if (lane.kind === "clone" && ok(lane.path, "rev-parse", "--verify", "--quiet", lane.branch)) git(root, "fetch", "--quiet", lane.path, `+${lane.branch}:${lane.branch}`);
    return { name, branch: lane.branch, item: lane.item, lane: lane.id };
  }
  return ok(root, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`) ? { name, branch: name } : undefined;
}

/**
 * NS-459: the files under the running hs's own source (the code this process executes) that a batch changed, when that source is in this repository's
 * main checkout; else none. Only hs's own checkout qualifies, so a landing in any other repository never reports (or acts on) branch code.
 */
export function ownSourceChanged(root: string, from: string, head: string, appDir: string = resolve(import.meta.dir, "..")): string[] {
  let rel: string;
  try {
    rel = relative(realpathSync(root), realpathSync(appDir));
  } catch {
    return [];
  }
  if (!rel || rel.startsWith("..") || resolve(rel) === rel) return [];
  return git(root, "diff", "--name-only", from, head, "--", rel, "packages/protocol/src").split("\n").filter(Boolean);
}

/**
 * NS-604: whether every path trunk moved is outside what the landing gate could read, so the gated batch may be rebased onto the new
 * trunk without gating again. Conservative: a path is inert only if it is not the batch's, not .haystack, not a register source, and
 * (every requirement is a support task that declares cache_inputs, and none of those match it, or it is the intake notes file and
 * no requirement's cache_inputs match it). Any builtin or undeclared requirement reads the whole tree as far as this can tell.
 */
export function movedInert(config: RunContext["config"], moved: string[], batch: string[], root: string): boolean {
  const reqs = landGate(config).gate.requires;
  const tasks = reqs.map((r) => (r.startsWith("repo:") ? config.support?.[r.slice(5).split(/\s/)[0]!] : undefined));
  const covered = tasks.every((t) => !!t?.cache_inputs?.length);
  const globs = tasks.flatMap((t) => (t?.cache_inputs?.length ? [t.cache_inputs] : []));
  const reads = (f: string) => globs.some((g) => g.some((x) => !x.startsWith("!") && new Bun.Glob(x).match(f)) && !g.some((x) => x.startsWith("!") && new Bun.Glob(x.slice(1)).match(f)));
  const sources = new Set(expandSources(root, config.register?.sources ?? []));
  const notes = (config.register as { intake?: string } | undefined)?.intake ?? "docs/notes.md";
  const taken = new Set(batch);
  return moved.length > 0 && moved.every((f) => !taken.has(f) && f !== ".haystack" && !sources.has(f) && !reads(f) && (covered || f === notes));
}

/**
 * NS-710: what the landing gate would be the first to run: per lane, the gate's tasks that are reused by the files they read and have no
 * recorded pass on the lane as it stands. Said before the gate starts, with where to run them; it never refuses.
 */
export async function firstRuns(ctx: Pick<RunContext, "root" | "config">, names: string[]): Promise<string[]> {
  const { passFor } = await import("./measure.ts");
  const { toolVersion } = await import("./version.ts");
  const tasks = landGate(ctx.config).gate.requires.flatMap((r) => (r.startsWith("repo:") ? [r.slice(5).split(/\s/)[0]!] : []));
  const lanes = await readLanes(ctx.root);
  const said: string[] = [];
  for (const n of names) {
    const lane = lanes.find((l) => l.id === n || l.item === n);
    if (!lane || !existsSync(lane.path)) continue;
    const unseen: string[] = [];
    for (const name of new Set(tasks)) {
      const task = ctx.config.support?.[name];
      if (task?.cache_inputs?.length && !(await passFor(lane.path, name, task.command, task.cache_inputs, toolVersion().version, task)).hit) unseen.push(`repo:${name}`);
    }
    if (unseen.length) said.push(`${n}: ${unseen.join(" and ")} ${unseen.length > 1 ? "have" : "has"} no recorded pass on the lane as it stands, so this landing is the first to run ${unseen.length > 1 ? "them" : "it"}; to know sooner, in ${lane.path}: ${unseen.map((u) => `hs run ${u}`).join(" && ")}`);
  }
  return said;
}

/** The trunk to land on: --into, else [land] trunk, else main, else the current branch. */
function trunkBranch(root: string, into?: string): string {
  if (into) return into;
  if (ok(root, "rev-parse", "--verify", "--quiet", "refs/heads/main")) return "main";
  return git(root, "symbolic-ref", "--short", "HEAD");
}

/** [gate.<land.gate>] if defined, else verify plus repo:test; [land] offload adds its support task last. */
export function landGate(config: RunContext["config"]): { name: string; gate: Gate } {
  const name = config.land?.gate ?? "land";
  const base: Gate = gates(config)[name] ?? {
    description: "The landing gate: verify, plus the repository's tests",
    requires: [...DEFAULT_VERIFY.requires, ...(config.support?.test ? ["repo:test"] : [])],
  };
  const offload = config.land?.offload;
  return { name, gate: offload ? { ...base, requires: [...base.requires, `repo:${offload}`] } : base };
}

/** The named definitions a requirement judges by, so "changed" can be told from "unchanged" (NS-388). */
function definitions(config: RunContext["config"], req: string): Record<string, unknown> {
  const [head, ...rest] = req.split(":");
  const arg = rest.join(":").trim();
  const table = (t: Record<string, unknown> | undefined, only?: string) => Object.fromEntries(Object.entries(t ?? {}).filter(([k]) => !only || k === only || new Bun.Glob(only).match(k)));
  if (req === "ratchets") return table(config.ratchet);
  if (head === "ratchet") return table(config.ratchet, arg);
  if (req === "boundaries") return table(config.boundary);
  if (head === "boundary") return table(config.boundary, arg);
  if (head === "measure") return table(config.measure, arg.split(/\s/)[0]);
  // The task that may excuse a failure (NS-656) is part of what the gate is.
  if (head === "repo") return { ...table(config.support, arg), ...table(config.support, config.support?.[arg]?.alone ?? arg) };
  return {};
}

/** Trunk's landing gate against the batch's: see ConfigChange. Pure. */
export function configChange(trunk: RunContext["config"], head: RunContext["config"], diff = "", there?: (path: string) => boolean): ConfigChange {
  const [a, b] = [landGate(trunk).gate.requires, landGate(head).gate.requires];
  const removed = a.filter((r) => !b.includes(r));
  const added = b.filter((r) => !a.includes(r));
  const changed: string[] = [];
  for (const r of a.filter((r) => b.includes(r))) {
    const [was, now] = [definitions(trunk, r), definitions(head, r)];
    const isBoundary = r === "boundaries" || r.split(":")[0] === "boundary";
    const gone = isBoundary
      ? Object.keys(was).flatMap((k) => boundaryLoosening(was[k] as BoundaryConfig, now[k] as BoundaryConfig | undefined, there).map((why) => `${k}: ${why}`))
      : Object.keys(was).filter((k) => !(k in now) || JSON.stringify(was[k]) !== JSON.stringify(now[k]));
    if (gone.length) changed.push(`${r} (${gone.join(", ")})`);
  }
  return { diff, removed, changed, added, loosened: [...removed, ...changed] };
}

/** A file's text at a revision, or undefined when it is not there. */
const showAt = (cwd: string, rev: string, path: string): string | undefined => gitRaw(cwd, "show", `${rev}:${path}`);

/**
 * NS-403: the baselines (a ratchet's, a boundary's, the register census) a batch loosens between trunk (`from`) and the batch head: a ratchet's number moved
 * the wrong way for its compare, a boundary baseline that gained violations or a higher knot, a census that lost identities, or a baseline deleted.
 * Tightening (the usual `hs ratchets --update` after progress) is not listed. Each line says which and by how much. Reads git only.
 */
export function baselineLoosening(cwd: string, from: string, head: string, config: RunContext["config"]): string[] {
  const out: string[] = [];
  const json = (text: string | undefined): Record<string, unknown> | undefined => {
    try {
      return text === undefined ? undefined : (JSON.parse(text) as Record<string, unknown>);
    } catch {
      return undefined;
    }
  };
  const files: { path: string; label: string; compare?: string }[] = [];
  for (const [n, r] of Object.entries(config.ratchet ?? {})) if (r.baseline) files.push({ path: r.baseline, label: `ratchet ${n}`, compare: r.compare ?? "nonincreasing" });
  for (const [n, b] of Object.entries(config.boundary ?? {})) if (b.baseline) files.push({ path: b.baseline, label: `boundary ${n}` });
  if (config.register?.census) files.push({ path: config.register.census, label: "census" });
  for (const f of files) {
    const [a, b] = [showAt(cwd, from, f.path), showAt(cwd, head, f.path)];
    if (a === undefined || a === b) continue;
    if (b === undefined) {
      out.push(`${f.label}: ${f.path} is deleted`);
      continue;
    }
    const [was, now] = [json(a), json(b)];
    if (!was || !now) continue;
    if (f.compare && typeof was.value === "number" && typeof now.value === "number") {
      const down = f.compare.includes("nonincreasing");
      if (down ? now.value > was.value : now.value < was.value) out.push(`${f.label}: ${f.path} ${was.value} → ${now.value} (${down ? "+" : ""}${now.value - was.value}; ${f.compare} says ${down ? "higher" : "lower"} is looser)`);
      continue;
    }
    const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    if (f.label.startsWith("boundary")) {
      const gained = strings(now.violations).filter((v) => !strings(was.violations).includes(v));
      if (gained.length) out.push(`${f.label}: ${f.path} accepts ${gained.length} more violation${gained.length === 1 ? "" : "s"} (${gained.slice(0, 3).join("; ")}${gained.length > 3 ? "; …" : ""})`);
      if (typeof was.knot === "number" && typeof now.knot === "number" && now.knot > was.knot) out.push(`${f.label}: ${f.path} knot ${was.knot} → ${now.knot} (+${now.knot - was.knot})`);
    } else {
      for (const [k, v] of Object.entries(was)) {
        const gone = strings(v).filter((x) => !strings(now[k]).includes(x));
        const moved = k === "pins" && gone.length ? movedPins(cwd, from, head, config.atlas?.source, gone) : new Map<string, string>();
        const lost = gone.filter((x) => !moved.has(x));
        const under = (id: string) => id.slice(0, id.indexOf("/"));
        const ways = Map.groupBy(moved, ([a, b]) => `${under(a)} → ${under(b)}`);
        const which = moved.size <= 2 ? [...moved].map(([a, b]) => `${a} → ${b}`) : [...ways].sort((a, b) => b[1].length - a[1].length).map(([way, l]) => `${way} ${l.length}`);
        if (moved.size) out.push(`${f.label}: ${f.path} moves ${moved.size} ${moved.size === 1 ? "pin" : "pins"} to another capability, with the same claim and the same proof (${which.join(", ")})`);
        if (lost.length) out.push(`${f.label}: ${f.path} drops ${lost.length} ${k} (${lost.slice(0, 5).join(", ")}${lost.length > 5 ? ", …" : ""})`);
      }
    }
  }
  return out;
}

/**
 * NS-800: of the pins whose names are gone, those the map now has under another capability, claim and proofs unchanged. A pin's name holds its
 * capability, so a move reads as a loss; a person asked to approve it should see which it is. Any other change of a pin stays a loss.
 */
function movedPins(cwd: string, from: string, head: string, source: string | undefined, gone: string[]): Map<string, string> {
  const at = (rev: string) => {
    const text = source ? showAt(cwd, rev, source) : undefined;
    return text === undefined ? [] : [...allCapabilities(parseAtlas(text, source!).atlas).values()].flatMap(({ cap }) => cap.pins ?? []);
  };
  const same = (p: AtlasPin) => JSON.stringify([p.claim, p.proofs]);
  const [was, now] = [new Map(at(from).map((p) => [p.id, p])), at(head)];
  const known = new Set(was.keys());
  const added = new Map(now.filter((p) => !known.has(p.id)).map((p) => [same(p), p.id]));
  return new Map(gone.flatMap((id) => {
    const p = was.get(id);
    const to = p && added.get(same(p));
    // One new pin stands for one that is gone: of two alike, the other is lost.
    if (!to || !added.delete(same(p))) return [];
    return [[id, to] as const];
  }));
}

const whoAmI = (root: string) => gitText(root, "config", "user.name") || process.env.USER || "unknown";

const sq = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * git's own options for the integration worktree's cherry-picks and merges (NS-95): register sources
 * merge by row id (hs register merge), so a state change and a new row never conflict, and other files as [land.merge] says. Nothing is
 * written to the repository's config or attributes; the options live as long as the command.
 */
export function registerDriver(root: string, config: RunContext["config"], dir: string): string[] {
  const sources = expandSources(root, config.register?.sources);
  const rules = Object.entries(config.land?.merge ?? {});
  if (!sources.length && !rules.length) return [];
  const lines: string[] = [];
  const drivers: string[] = [];
  const driver = (name: string, said: string, command: string) => drivers.push("-c", `merge.${name}.name=${said}`, "-c", `merge.${name}.driver=${command}`);
  // [land.merge] (NS-561). In a cherry-pick, a squash and a merge alike, %A is what the batch has and %B what the lane has.
  for (const [i, [pattern, rule]] of rules.entries()) {
    lines.push(`${pattern} merge=${rule === "union" ? "union" : `hs-land-${i}`}`);
    if (rule !== "union") driver(`hs-land-${i}`, `[land.merge] ${pattern}`, rule === "lane" ? "cp %B %A" : rule === "trunk" || madeBy(rule) ? "true" : rule);
  }
  if (sources.length) driver("hs-register", "hs register merge", `${selfArgv().map(sq).join(" ")} register merge %O %A %B`);
  lines.push(...sources.map((s) => `/${s.replace(/^\.?\//, "")} merge=hs-register`));
  const attributes = join(dir, "register-attributes");
  writeFileSync(attributes, `${lines.join("\n")}\n`);
  return ["-c", `core.attributesFile=${attributes}`, ...drivers];
}

/**
 * Makes the generated files again on the batch (NS-681): each `make: COMMAND` of [land.merge], once however many files it writes, committed when they
 * changed. The commands are trunk's, never the batch's. One that fails, or changes a tracked file no rule of its own names, stops the landing.
 */
export function makeAgain(wt: string, config: RunContext["config"]): { made: string[]; problem?: string[] } {
  const made: string[] = [];
  const changed = () => new Set((gitRaw(wt, "diff", "--name-only", "-z") ?? "").split("\0").filter(Boolean));
  for (const [command, patterns] of makers(config.land?.merge)) {
    const before = changed();
    const r = Bun.spawnSync(["sh", "-c", command], { cwd: wt, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
    if (r.exitCode !== 0) return { made, problem: [`make: ${command} exited ${r.exitCode}`, ...(r.stderr.toString().trim() || r.stdout.toString().trim()).split("\n").slice(-5)] };
    const own = matching(patterns);
    const wrote = [...changed()].filter((f) => !before.has(f));
    const other = wrote.filter((f) => !own(f));
    if (other.length) return { made, problem: [`make: ${command} also changed ${other.slice(0, 5).join(", ")}, which its rule in [land.merge] does not name`] };
    // A file it writes for the first time is not tracked yet: the rule names it, so it is kept too.
    const fresh = (gitRaw(wt, "ls-files", "--others", "--exclude-standard", "-z") ?? "").split("\0").filter((f) => f && own(f));
    if (wrote.length || fresh.length) git(wt, "add", "--", ...wrote, ...fresh);
    made.push(...wrote, ...fresh);
  }
  if (made.length) git(wt, "commit", "--quiet", "-m", `Make ${made.length === 1 ? made[0] : `${made.length} generated files`} again`);
  return { made };
}

export interface Citing { spec: string; items: { id: string; state: string }[] }

/**
 * The rows whose words name a test file a landing changed, to be read again (NS-564, after Kyrie's land.sh): a spec rewritten under a later ruling can
 * leave the row it closed saying the opposite. By the file's name, or its stem where that is two words or more; a stem of one word is any word. Pure.
 */
export function citing(files: string[], items: Pick<Item, "id" | "state" | "what" | "said">[], own: string[] = []): Citing[] {
  return files.flatMap((spec) => {
    const file = basename(spec);
    const stem = /^(.+?)(?:\.pin|\.e2e|\.acceptance|\.accept)?(?:\.(?:test|spec)\.[cm]?[jt]sx?|_(?:test\.(?:go|py)|spec\.rb))$/.exec(file)?.[1] ?? /^(test_.+)\.py$/.exec(file)?.[1];
    if (!stem) return [];
    const words = [file, ...(/[-_]/.test(stem) ? [stem] : [])].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const names = new RegExp(`(?<![\\w-])(?:${words.join("|")})(?!\\w|-[a-z0-9])`);
    const rows = items.filter((i) => !own.includes(i.id) && names.test(`${i.what} ${i.said ?? ""}`));
    return rows.length ? [{ spec, items: rows.map(({ id, state }) => ({ id, state })) }] : [];
  });
}

/** Put one change on top of the integration head; leaves the worktree clean either way. */
function stack(wt: string, change: Change, base: string, strategy: Strategy, driver: string[] = []): Pick<ChangeResult, "status" | "detail"> {
  const ok = (cwd: string, ...args: string[]) => gitOk(cwd, ...driver, ...args);
  const range = `${base}..${change.branch}`;
  let files: string[] = [];
  const clash = () => void (files = (gitRaw(wt, "diff", "--name-only", "--diff-filter=U", "-z") ?? "").split("\0").filter(Boolean));
  if (strategy === "rebase-ff") {
    // NS-494: commits whose patch is already on the stack (a lane rebased onto another lane carries its commits) are skipped, as git rebase does, by patch-id.
    const fresh = gitRaw(wt, "cherry", "HEAD", change.branch, base)?.split("\n").filter((l) => l.startsWith("+ ")).map((l) => l.slice(2));
    if (fresh && !fresh.length) return { status: "stacked" };
    let applied = ok(wt, "cherry-pick", "--allow-empty", ...(fresh ?? [range]));
    // NS-100: a commit that leaves nothing once its files are put together (one that only rewrote a lockfile the batch makes again) stops
    // the pick with no file to name. It is skipped, as git rebase drops it, and the pick goes on.
    while (!applied && ok(wt, "rev-parse", "--verify", "--quiet", "CHERRY_PICK_HEAD") && ok(wt, "diff", "--quiet", "HEAD")) applied = ok(wt, "cherry-pick", "--skip");
    if (applied) return { status: "stacked" };
    clash();
    ok(wt, "cherry-pick", "--abort");
  } else if (strategy === "squash") {
    if (ok(wt, "merge", "--squash", change.branch)) {
      const subjects = git(wt, "log", "--reverse", "--format=- %s", range);
      git(wt, "commit", "--allow-empty", "-m", `Land ${change.item ?? change.name}\n\n${subjects}`);
      return { status: "stacked" };
    }
    clash();
    git(wt, "reset", "--hard", "--quiet", "HEAD");
  } else {
    if (ok(wt, "merge", "--no-ff", "-m", `Land ${change.item ?? change.name}`, change.branch)) return { status: "stacked" };
    clash();
    ok(wt, "merge", "--abort");
  }
  return { status: "conflict", detail: `does not apply on the batch with ${strategy}${files.length ? `: ${files.slice(0, 5).join(", ")}${files.length > 5 ? ` and ${files.length - 5} more` : ""}` : ""}` };
}

export async function land(ctx: RunContext, names: string[], opts: LandOptions = {}): Promise<Landing> {
  ctx = entering(ctx); // a landing runs its gate (NS-614)
  const { root, config } = ctx;
  const strategy = (opts.strategy ?? config.land?.strategy ?? "rebase-ff") as Strategy;
  if (!STRATEGIES.includes(strategy)) throw new Error(`unknown strategy "${strategy}" (${STRATEGIES.join(", ")})`);
  for (const [pattern, rule] of Object.entries(config.land?.merge ?? {})) {
    const fault = mergeRuleFault(pattern, rule);
    if (fault) throw new Error(`[land.merge] ${fault}`);
  }
  const trunk = trunkBranch(root, opts.into ?? config.land?.trunk);
  // NS-408: the final fast-forward rewrites the main worktree's files, so refuse before stacking or gating when it has tracked changes.
  if (!opts.dryRun && ok(root, "symbolic-ref", "--quiet", "HEAD") && git(root, "symbolic-ref", "--short", "HEAD") === trunk) {
    const dirty = git(root, "diff", "--name-only", "HEAD").split("\n").filter(Boolean);
    if (dirty.length) throw new Error(`the main worktree has uncommitted changes to tracked files (${dirty.join(", ")}): commit or stash them, then land again`);
  }
  const changes: Change[] = [];
  for (const n of names) {
    const c = await findChange(root, n);
    if (!c) throw new Error(`${n} is neither a lane (hs lane list) nor a branch`);
    changes.push(c);
  }

  // A landed lane's earlier commits are on trunk, but rebased copies have other SHAs (their commit times can differ), so merge-base cannot see that.
  // Start after the landed tip instead, or those commits are picked again and conflict as redundant (NS-409).
  const landedTips = new Map((await readLanes(root)).flatMap((l) => (l.landed ? [[l.id, l.landed.tip] as const] : [])));
  const baseOf = (c: Change): string => {
    const tip = c.lane ? landedTips.get(c.lane) : undefined;
    return tip && gitOk(root, "merge-base", "--is-ancestor", tip, c.branch) ? tip : git(root, "merge-base", from, c.branch);
  };

  const id = `land-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const dir = join(commonDir(root), "haystack");
  const wt = join(dir, "integration", id);
  const from = git(root, "rev-parse", `refs/heads/${trunk}`);
  mkdirSync(join(dir, "integration"), { recursive: true });
  git(root, "worktree", "add", "--quiet", "--detach", wt, from);
  // NS-646: whose worktree this is, for `hs lane prune`; removed with it, and on a signal.
  const pid = `${wt}.pid`;
  writeFileSync(pid, String(process.pid));
  const tidy = () => {
    ok(root, "worktree", "remove", "--force", wt);
    rmSync(wt, { recursive: true, force: true });
    rmSync(pid, { force: true });
    ok(root, "worktree", "prune");
  };
  const onSignal = () => (tidy(), process.exit(130));
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const driver = registerDriver(wt, config, dir);
  // Trunk's own committed config is the baseline a batch that changes .haystack is judged against (NS-388).
  const trunkConfig = existsSync(join(wt, ".haystack")) ? await readHaystackConfig(wt).catch(() => config) : config;
  const results: ChangeResult[] = [];
  let gate: GateResult | undefined;
  let trunkGate: GateResult | undefined;
  let gateRuns = 0;
  const stalls: string[] = [];
  const flakes: Flake[] = [];
  const gateMs: number[] = [];
  const began = performance.now();
  const slotBefore = slotWaited();
  let firstGate: number | undefined;
  let head = from;
  let change: ConfigChange | undefined;
  let selfJudged: Landing["selfJudged"];
  let reverts: Landing["reverts"];
  let bounds: string[] = [];
  const refusals: string[] = [];
  let proposed: string[] = [];
  let warnings: string[] = [];
  let prepared: Landing["prepare"];
  const leaseRefusals: string[] = [];
  const leaseWarnings: string[] = [];
  /**
   * NS-397: stage the register closures (the stacked changes' items, and the ids their commit subjects lead with, NS-419)
   * as a commit on the worktree's head, so the gate judges the very revision that is published. Used by the full batch and
   * by every bisect trial, so each tested subset carries only its own closures.
   */
  const stage = async (cs: ChangeResult[]): Promise<{ head: string; proposed: string[]; warnings: string[] }> => {
    const { items } = await readRegister(wt, config.register);
    const prefixes = new Set([...(config.register?.prefixes ?? []), ...items.map((i) => idPrefix(i.id))]);
    const wanted: string[] = [];
    const unknown: string[] = [];
    for (const c of cs) {
      const subjects = git(root, "log", "--format=%s", `${from}..${c.branch}`).split("\n");
      const leading = subjects.flatMap((subject) => leadingIds(subject, prefixes));
      // NS-526: a lane's --item closes on landing, unless its commits name the item only in passing ("Toward NS-461: …")
      // and none leads with it: that lane did part of the work, so the item stays open, said. Commits that never name it
      // (a lane made for the item, its commits saying what they did) still close it.
      const mentions = (id: string) => subjects.some((s) => !s.trimStart().startsWith(id) && new RegExp(`(^|[^A-Za-z0-9-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^0-9]|$)`).test(s));
      if (!c.item) wanted.push(c.name);
      else if (leading.includes(c.item) || !mentions(c.item)) wanted.push(c.item);
      else if (items.some((i) => i.id === c.item && i.state !== "closed")) unknown.push(`${c.item} stays open: its commits name it only in passing, none leads with it`);
      for (const id of leading) {
        if (items.some((i) => i.id === id)) wanted.push(id);
        else if (!unknown.includes(id)) unknown.push(id);
      }
    }
    const ids: string[] = [];
    for (const id of new Set(wanted)) {
      const item = items.find((i) => i.id === id);
      if (!item || item.state === "closed") continue;
      const patch = await planSetState(wt, config.register, item.id, "closed");
      await Bun.write(join(wt, patch.path), patch.next);
      git(wt, "add", "--", patch.path);
      ids.push(item.id);
    }
    if (ids.length) git(wt, "commit", "--quiet", "-m", `Land ${ids.join(" ")}: close ${ids.length === 1 ? "its register item" : "their register items"}`);
    return { head: git(wt, "rev-parse", "HEAD"), proposed: ids, warnings: unknown };
  };
  try {
    const batch = config.land?.batch ?? Infinity;
    // NS-438: the ids each change added to the register against the id leases. An id inside another lane's lease refuses the whole batch
    // (nothing is stacked or gated): a lease is a promise to that lane, and two items with one id is the harm. Outside its own lease only warns.
    const { live } = readLeases(root);
    if (live.length)
      for (const c of changes) {
        const verdict = judgeIds(await addedIds(root, config.register, baseOf(c), c.branch), c.lane, live);
        leaseRefusals.push(...verdict.refused.map((r) => `${c.name}: ${r}`));
        leaseWarnings.push(...verdict.warned.map((r) => `${c.name}: ${r}`));
      }
    // NS-784: the trunk keeps a lane's commits for good, and no item closes by a subject that says nothing. (A squash makes its own subject.)
    if (strategy !== "squash" && !leaseRefusals.length) {
      for (const c of changes)
        for (const line of git(root, "log", "--no-merges", "--reverse", "--format=%h %s", `${baseOf(c)}..${c.branch}`).split("\n").filter(Boolean)) {
          const [sha, subject] = [line.split(" ", 1)[0]!, line.slice(line.indexOf(" ") + 1)];
          if (saysNothing(subject)) refusals.push(`${c.name}: commit ${sha} is called "${subject}", which says nothing of what it does, and ${trunk} would keep it: reword it (git rebase -i, or git commit --amend for the last one)`);
        }
      if (refusals.length && !opts.dryRun) throw new RefusedEarly();
    }
    for (const [i, c] of leaseRefusals.length ? [] : changes.entries()) {
      const base = baseOf(c);
      const commits = Number(git(root, "rev-list", "--count", `${base}..${c.branch}`));
      const tip = git(root, "rev-parse", `refs/heads/${c.branch}`);
      if (i >= batch) results.push({ ...c, commits, tip, status: "deferred", detail: `over [land] batch = ${batch}` });
      else if (!commits) results.push({ ...c, commits, tip, status: "empty", detail: `nothing on ${c.branch} that ${trunk} lacks` });
      else results.push({ ...c, commits, tip, ...stack(wt, c, base, strategy, driver) });
    }
    head = git(wt, "rev-parse", "HEAD");
    const batchHead = head;
    if (head !== from) ({ head, proposed, warnings } = await stage(results.filter((r) => r.status === "stacked")));
    // NS-449: the funnel, before the gate spends anything: each item this landing would close must be in the running sprint (or #hotfix).
    // NS-693: the sprint as the batch leaves it, like the register: `hs sprint add` run in the lane is the way through the refusal names.
    if (proposed.length) {
      const S = await import("./sprint.ts");
      S.enforceFunnel(await S.funnel(wt, config, proposed, new Date(), (await readRegister(wt, config.register)).items));
    }
    // What the batch at `h` changes in the landing gate and its baselines, from git alone: no gate runs.
    const assess = async (h: string): Promise<{ cfg: typeof config; found?: ConfigChange }> => {
      let cfg = config;
      let found: ConfigChange | undefined;
      if (!gitOk(wt, "diff", "--quiet", from, h, "--", ".haystack")) {
        cfg = existsSync(join(wt, ".haystack")) ? await readHaystackConfig(wt) : ({} as typeof config);
        found = configChange(trunkConfig, cfg, git(wt, "diff", from, h, "--", ".haystack"), (path) => gitOk(wt, "cat-file", "-e", `${h}:${path}`));
      }
      // NS-403: a lowered bar or a dropped entry in a baseline file is a loosening too, whether or not .haystack changed.
      const lowered = baselineLoosening(wt, from, h, trunkConfig);
      if (lowered.length) {
        found ??= { diff: "", removed: [], changed: [], added: [], loosened: [] };
        found.baselines = lowered;
        found.loosened.push(...lowered);
      }
      return { cfg, found };
    };
    // NS-622: a batch that loosens the landing gate, with no --accept-config, is refused before anything is prepared or gated: a passing gate
    // could not land it anyway, and a gate takes minutes. (A person who passes the flag gets the gate, whose verdict still counts.)
    // NS-639: a dry run goes on to every other refusal that git or lint can judge without the gate (lost identities, the reverts guard) and lists them all.
    if (head !== from && (!opts.acceptConfig || opts.dryRun)) {
      const { cfg, found } = await assess(head);
      const loose = !opts.acceptConfig && !!found?.loosened.length;
      if (loose) change = found;
      if (opts.dryRun) {
        if (loose) refusals.push("the batch loosens the landing gate: --accept-config --reason R");
        if (cfg.register?.census && landGate(cfg).gate.requires.some((r) => r === "lint" || r === "lint:strict")) {
          const census = (await (await import("./lint.ts")).lint(wt, cfg)).errors.filter((i) => i.rule === "census" && !i.message.startsWith("not judged"));
          for (const i of census) refusals.push(`identities lost (the gate's lint fails): ${i.message}`);
        }
        const days = config.land?.reverts_days ?? 3;
        const files = revertedFiles(root, from, head, days);
        if (files.length) {
          reverts = { files, days, ...(opts.allowReverts?.trim() ? { allowed: { reason: opts.allowReverts.trim() } } : {}) };
          if (!reverts.allowed) refusals.push(`the batch deletes ${files.length} file${files.length === 1 ? "" : "s"} ${trunk} touched in the last ${days} days (${files.slice(0, 5).join(", ")}${files.length > 5 ? ", …" : ""}): --allow-reverts WHY`);
        }
        if (refusals.length) throw new RefusedEarly();
      } else if (loose) throw new RefusedEarly();
    }
    // NS-557: the worktree gets the dependency setup the repository declares, once, before the gate's first requirement.
    // (A bisect trial only resets tracked files, which leaves what this made in place, so it needs no second run.)
    const prep = head !== from ? { link: config.land?.link ?? (config.land?.setup ? undefined : config.adopt?.link), setup: config.land?.setup ?? (config.land?.link ? undefined : config.adopt?.setup) } : {};
    if (prep.link?.length || prep.setup) {
      const t0 = performance.now();
      const p = prepareWorktree(root, wt, prep, config.land?.link || config.land?.setup ? "land" : "adopt");
      const ms = Math.round(performance.now() - t0);
      const took = `${(ms / 1000).toFixed(1)}s`;
      const line = `prepare: ${[...p.did.filter((d) => d.startsWith("linked ")).map((d) => d.replace(/^linked /, "linked ")), ...(prep.setup && p.ok ? [`setup ${took}`] : [])].join(", ") || "nothing to do"}${p.warnings?.length ? `; warning: ${p.warnings[0]}, so the worktree runs the main checkout's source there: link is for dependency directories, use setup for workspace packages` : ""}`;
      console.error(p.ok ? line : `prepare: setup failed (${took})`);
      prepared = { line: p.ok ? line : `setup failed after ${took}`, ms, ok: p.ok, ...(p.problem ? { problem: p.problem } : {}) };
      if (!p.ok) throw new SetupFailed();
    }
    // NS-681: what the batch's files generate, made on the batch itself; the gate then judges the very files that land.
    const remake = (h: string): string => {
      if (h === from) return h;
      const { made, problem } = makeAgain(wt, config);
      if (problem) {
        prepared = { ...prepared, line: problem[0]!, ms: prepared?.ms ?? 0, ok: false, problem };
        throw new SetupFailed();
      }
      if (made.length) console.error(`made again: ${made.join(", ")}`);
      return git(wt, "rev-parse", "HEAD");
    };
    head = remake(head);
    // The gate sees a batch exactly as it would land: run it in the integration worktree.
    // When the batch changes .haystack the gate is the integration head's, and what it loosens from trunk's is recorded (NS-388).
    // With `asked`, only those of its requirements: what one failed lane has to be compared with (NS-682).
    const judge = async (h: string, failFast = false, asked?: { requires: string[]; files: Map<string, string[]> }): Promise<{ gate: GateResult; change?: ConfigChange }> => {
      const { cfg, found } = await assess(h);
      const { name, gate: whole } = landGate(cfg);
      const g = asked ? { ...whole, requires: whole.requires.filter((r) => asked.requires.includes(r)) } : whole;
      // A test file the batch itself changes is judged as it ran.
      const excuses: Excuses = { changed: new Set(git(wt, "diff", "--name-only", from, h).split("\n")), found: flakes, failed: failedFiles, only: asked?.files };
      const run = () => runGate({ ...ctx, root: wt, excuses, config: { ...cfg, gate: { ...cfg.gate, [name]: g } }, revision: h.slice(0, 12) }, name, { failFast });
      const timed = async () => {
        const t0 = performance.now();
        firstGate ??= t0;
        try {
          return await run();
        } finally {
          gateMs.push(Math.round(performance.now() - t0));
        }
      };
      let result = await timed();
      // NS-623: a suite whose every test timed out was a stalled machine, not a verdict on the code: say so, and gate once more.
      if (!result.passed && stalledMachine(result.failures)) {
        console.error("gate: every failing test timed out together: the machine stalled, not the code; gating once more");
        stalls.push(failureDigest(result.failures).first);
        result = await timed();
      }
      return { gate: result, change: found };
    };
    const failedFiles = new Map<string, string[]>();
    /**
     * What to ask trunk after a lane alone in its batch failed (NS-682): the requirements it failed, a suite by the files that failed in it, and not
     * a ratchet read from that suite. Undefined when trunk was never asked any of it, or a file is new with the lane: the lane is to blame.
     */
    const toAsk = (g: GateResult) => {
      const failed = g.requirements.filter((r) => !r.passed && !r.notRun).map((r) => r.requirement);
      const tasks = failed.filter((r) => r.trim().startsWith("repo:"));
      const files = new Map([...failedFiles].map(([task, fs]) => [task, fs.filter((f) => ok(root, "cat-file", "-e", `${from}:${f}`))] as const).filter(([task]) => failedFiles.get(task)!.length && failedFiles.get(task)!.length <= MOST_ASKED));
      const requires = (tasks.length ? tasks : failed).filter((r) => files.get(r.trim().slice("repo:".length))?.length !== 0);
      return { requires, files };
    };
    const trial = async (cs: ChangeResult[], total: number): Promise<{ head: string; proposed: string[]; warnings: string[]; gate?: GateResult; change?: ConfigChange }> => {
      git(wt, "reset", "--hard", "--quiet", from);
      for (const c of cs) if (stack(wt, c, baseOf(c), strategy, driver).status !== "stacked") return { head: from, proposed: [], warnings: [] };
      const staged = await stage(cs);
      staged.head = remake(staged.head);
      gateRuns++;
      // A trial needs only pass or fail, so it stops at the first failure whatever the gate's mode; the full gate on the batch keeps its own.
      console.error(`bisect: gating ${cs.length} of ${total} lanes (${cs.map((c) => c.name).join(", ")})`);
      return { ...staged, ...(await judge(staged.head, true)) };
    };
    if (head !== from) {
      gateRuns++;
      ({ gate, change } = await judge(head));
    }
    // NS-601: before blaming a branch, gate trunk alone (once per trunk sha per process). A trunk that fails its own gate makes every batch fail it.
    if (gate && !gate.passed && head !== from) {
      const key = `${commonDir(root)}@${from}`;
      let t = trunkGates.get(key);
      const alone = results.filter((c) => c.status === "stacked").length === 1 ? toAsk(gate) : undefined;
      if (!t && alone) {
        const { requires, files } = alone;
        const whole = landGate((await assess(from)).cfg).gate.requires;
        if (requires.some((r) => whole.includes(r))) {
          git(wt, "reset", "--hard", "--quiet", from);
          console.error(`asking ${trunk}@${from.slice(0, 8)} only what the lane failed: ${requires.map((r) => (files.get(r.trim().slice(5)) ? `${r} (${files.get(r.trim().slice(5))!.join(", ")})` : r)).join(", ")}`);
          gateRuns++;
          t = (await judge(from, true, alone)).gate;
        }
      } else if (!t) {
        git(wt, "reset", "--hard", "--quiet", from);
        console.error(`gating ${trunk}@${from.slice(0, 8)} alone, before looking for a branch to blame`);
        gateRuns++;
        t = (await judge(from, true)).gate;
        trunkGates.set(key, t);
      }
      if (t && !t.passed) trunkGate = t;
    }
    if (gate && !gate.passed && !trunkGate) {
      // Bisect: `good` only grows on a passing gate, so what lands is exactly what was last gated.
      const good: ChangeResult[] = [];
      const stacked = results.filter((c) => c.status === "stacked");
      const bisect = async (cands: ChangeResult[], failed?: GateResult): Promise<void> => {
        if (cands.length === 1) {
          const first = failed ? failureDigest(failed.failures).first : "";
          const why = failed ? `fails gate ${failed.name}${first ? `: ${first}` : ""}` : "does not apply without the rest of the batch";
          Object.assign(cands[0]!, { status: "culprit", detail: why });
          return;
        }
        const mid = Math.ceil(cands.length / 2);
        const [left, right] = [cands.slice(0, mid), cands.slice(mid)];
        const t = await trial([...good, ...left], stacked.length);
        if (t.gate?.passed) {
          good.push(...left);
          [head, gate, change, proposed, warnings] = [t.head, t.gate, t.change, t.proposed, t.warnings];
          // good + right is the set that just failed: no need to gate it again.
          return bisect(right, failed);
        }
        await bisect(left, t.gate);
        const u = await trial([...good, ...right], stacked.length);
        if (u.gate?.passed) {
          good.push(...right);
          [head, gate, change, proposed, warnings] = [u.head, u.gate, u.change, u.proposed, u.warnings];
        } else await bisect(right, u.gate);
      };
      await bisect(stacked, gate);
      // NS-100: a lane left out as a conflict may only have met a lane the gate then threw out. Said, so that nobody rebases it for nothing.
      const culprits = stacked.filter((c) => c.status === "culprit" && c.detail?.startsWith("fails gate"));
      for (const c of culprits.length ? results.filter((c) => c.status === "conflict") : []) {
        git(wt, "reset", "--hard", "--quiet", good.length ? head : from);
        if (stack(wt, c, baseOf(c), strategy, driver).status === "stacked") c.detail += `; it applies without ${culprits.map((x) => x.name).join(" and ")}, which failed the gate: land it again`;
      }
    }
    // NS-459: the gate ran with the hs that started this process (trunk's). If the batch changes that hs's own code and .haystack, a failure may be the
    // old hs not understanding the new config. Branch code is never run from here: say so and print the command that judges it with the batch's own hs.
    if (gate && !gate.passed && batchHead !== from) {
      const files = ownSourceChanged(root, from, batchHead, opts.ownSource);
      if (files.length && !gitOk(wt, "diff", "--quiet", from, batchHead, "--", ".haystack")) {
        const lanes = await readLanes(root);
        const lane = changes.length === 1 ? lanes.find((l) => l.id === changes[0]!.lane) : undefined;
        selfJudged = { files: files.slice(0, 5), command: `bun ${lane ? lane.path : "<the batch's checkout>"}/bin/hs land ${changes.map((c) => c.name).join(" ")}` };
      }
    }
    // A lane cannot loosen its own gate: what it removed or changed lands only with a person's --accept-config.
    if (gate?.passed && change?.loosened.length && opts.acceptConfig) change.accepted = { by: whoAmI(root), at: new Date().toISOString(), ...(opts.acceptReason?.trim() ? { reason: opts.acceptReason.trim() } : {}) };
    const refused = !!(gate?.passed && change?.loosened.length && !change.accepted);
    if (gate?.passed) {
      const days = config.land?.reverts_days ?? 3;
      const files = revertedFiles(root, from, head, days);
      if (files.length) reverts = { files, days, ...(opts.allowReverts?.trim() ? { allowed: { reason: opts.allowReverts.trim() } } : {}) };
    }
    // NS-762: the batch may hold here and still cross a bound only the release holds. Said, never a bar, and never a reason to fail.
    if (gate?.passed && !refused) {
      try {
        git(wt, "reset", "--hard", "--quiet", head);
        const { cfg } = await assess(head);
        const at = (name: string) => readings(root, { kind: "measure", name }).filter((r) => r.value !== undefined && r.revision.length >= 7 && head.startsWith(r.revision)).at(-1)?.value;
        bounds = await crossedBounds({ ...ctx, root: wt, config: cfg, revision: head.slice(0, 12) }, landGate(cfg).gate.requires, at, (name) => measureTime(root, name));
      } catch {
        // nothing to warn about
      }
    }
    if (gate?.passed && !refused && !(reverts && !reverts.allowed) && !opts.dryRun) {
      // NS-422: an untracked file the candidate would write blocks the fast-forward; say so before anything is published.
      if (ok(root, "symbolic-ref", "--quiet", "HEAD") && git(root, "symbolic-ref", "--short", "HEAD") === trunk) {
        const untracked = new Set(git(root, "ls-files", "--others", "--exclude-standard").split("\n").filter(Boolean));
        const blocking = git(root, "diff", "--name-only", from, head).split("\n").filter((f) => untracked.has(f));
        if (blocking.length) throw new Error(`untracked files in the main worktree are in the way of this landing (${blocking.join(", ")}): move or remove them, then land again`);
      }
    }
  } catch (e) {
    if (!(e instanceof SetupFailed) && !(e instanceof RefusedEarly)) throw e;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    tidy();
  }

  let failure: string | undefined = prepared && !prepared.ok ? `setup failed: ${(prepared.problem ?? []).join(" | ")}`.slice(0, 600) : undefined;
  let status: Landing["status"] = prepared && !prepared.ok ? "setup-failed" : leaseRefusals.length ? "lease-refused" : !gate && change?.loosened.length && !change.accepted ? "config-refused" : !gate && refusals.length ? (refusals[0]!.startsWith("the batch deletes") ? "reverts-refused" : "refused") : !gate ? "nothing-to-land" : !gate.passed ? "gate-failed" : change?.loosened.length && !change.accepted ? "config-refused" : reverts && !reverts.allowed ? "reverts-refused" : opts.dryRun ? "dry-run" : "landed";
  let landedFrom = from;
  let rebased: Landing["rebased"];
  if (status === "landed") {
    // NS-604: trunk moved during the gate. Moved commits that touch nothing the gate reads: rebase the gated batch onto them and land it, said.
    // Anything else: gate once more on the new base. A conflict, or a second move, is a stop (the fast-forward below fails as it always did).
    const now = git(root, "rev-parse", `refs/heads/${trunk}`);
    if (now !== from) {
      const moved = git(root, "diff", "--name-only", from, now).split("\n").filter(Boolean);
      const batchFiles = git(root, "diff", "--name-only", from, head).split("\n").filter(Boolean);
      const wt2 = join(dir, "integration", `${id}-rebase`);
      let onto: string | undefined;
      if (!opts.regated && ok(root, "merge-base", "--is-ancestor", from, now) && movedInert(config, moved, batchFiles, root)) {
        git(root, "worktree", "add", "--quiet", "--detach", wt2, head);
        try {
          if (ok(wt2, "rebase", "--quiet", "--rebase-merges", "--onto", now, from)) onto = git(wt2, "rev-parse", "HEAD");
          else ok(wt2, "rebase", "--abort");
        } finally {
          git(root, "worktree", "remove", "--force", wt2);
          rmSync(wt2, { recursive: true, force: true });
        }
      }
      if (onto) {
        rebased = { how: "kept", from, onto: now, gated: head, moved };
        [landedFrom, head] = [now, onto];
      } else if (!opts.regated && ok(root, "merge-base", "--is-ancestor", from, now)) {
        const again = await land(ctx, names, { ...opts, regated: { from, onto: now, moved } });
        const mine = gateMs.length ? { slotMs: slotWaited() - slotBefore, candidateMs: Math.round((firstGate ?? performance.now()) - began), gateMs } : undefined;
        const timing = mine ? { slotMs: mine.slotMs + (again.timing?.slotMs ?? 0), candidateMs: mine.candidateMs + (again.timing?.candidateMs ?? 0), gateMs: [...mine.gateMs, ...(again.timing?.gateMs ?? [])] } : again.timing;
        return { ...again, ...(timing ? { timing } : {}), gateRuns: again.gateRuns + gateRuns, rebased: { how: "regated", from, onto: now, moved } };
      }
    }
  }
  if (status === "landed") {
    // Fast-forward the trunk; compare-and-swap so a trunk that moved meanwhile is never clobbered.
    const current = ok(root, "symbolic-ref", "--quiet", "HEAD") ? git(root, "symbolic-ref", "--short", "HEAD") : "";
    try {
      if (current === trunk) git(root, "merge", "--ff-only", "--quiet", head);
      else git(root, "update-ref", `refs/heads/${trunk}`, head, landedFrom);
    } catch (e) {
      // NS-408: the batch passed its gate but did not land: say so, name the head (kept under a ref), and mark nothing landed.
      status = "ff-failed";
      failure = (e as Error).message;
      ok(root, "update-ref", `refs/haystack/${id}`, head);
    }
  }
  // NS-397: what is published is what the gate judged. NS-422: closures are closed only once trunk moved.
  const judged = gate ? head : undefined;
  const closed = status === "landed" ? proposed : [];
  if (status === "landed") {
    // The lanes' branches keep their own commits (rebase-ff cherry-picks; squash and merge make new ones): record what landed so they stop showing as ahead (NS-258).
    const marks: Record<string, LandedMark> = {};
    for (const c of results) if (c.status === "stacked" && c.lane && c.tip) marks[c.lane] = { at: new Date().toISOString(), landing: id, trunk, sha: head, tip: c.tip };
    await markLanded(root, marks);
  }
  // NS-451: a dry run is a prediction: no receipt, so landing history and stats never count it as a landing.
  const receipt = opts.dryRun ? "" : join(dir, "landings", `${id}.json`);
  const uncommitted: { name: string; files: string[] }[] = [];
  if (opts.dryRun) {
    const lanes = await readLanes(root);
    for (const c of changes) {
      const lane = lanes.find((l) => l.id === c.lane);
      if (!lane || !existsSync(lane.path)) continue;
      const files = (gitRaw(lane.path, "status", "--porcelain", "--untracked-files=all") ?? "").split("\n").filter(Boolean).map((l) => l.slice(3));
      if (files.length) uncommitted.push({ name: c.name, files });
    }
  }
  // NS-564: told, never a bar. A spec the batch adds was cited by nobody before it.
  let again: Citing[] = [];
  if (status === "landed" || status === "dry-run") {
    const specs = git(root, "diff", "--name-only", "--diff-filter=MDR", landedFrom, head).split("\n").filter(Boolean);
    again = citing(specs, (await readRegister(root, config.register)).items, proposed);
  }
  // NS-400: trunk moved files since a lane's base that the lane also changes: a rebase now finds the conflicts, instead of the landing gate later.
  const behind: NonNullable<Landing["behind"]> = [];
  for (const c of changes) {
    try {
      const mb = git(root, "merge-base", from, c.branch);
      if (mb === from || baseOf(c) !== mb) continue;
      const theirs = new Set(git(root, "diff", "--name-only", mb, from).split("\n").filter(Boolean));
      const files = git(root, "diff", "--name-only", mb, c.branch).split("\n").filter((f) => f && theirs.has(f));
      if (!files.length) continue;
      const commits = git(root, "log", "--format=%h %s", `${mb}..${from}`, "--", ...files).split("\n").filter(Boolean);
      behind.push({ name: c.name, base: mb, files, commits });
    } catch {
      // a branch that cannot be compared has nothing to warn about
    }
  }
  const landing: Landing = { id, at: new Date().toISOString(), trunk, strategy, from: landedFrom, head, ...(rebased ? { rebased } : {}), ...(again.length ? { again } : {}), ...(judged ? { judged } : {}), gate, gateRuns, ...(stalls.length ? { stalled: stalls } : {}), ...(flakes.length ? { flakes } : {}), ...(gateMs.length ? { timing: { slotMs: slotWaited() - slotBefore, candidateMs: Math.round((firstGate ?? performance.now()) - began), gateMs } } : {}), status, changes: results, closed, proposed, ...(warnings.length ? { warnings } : {}), ...(leaseRefusals.length ? { leaseRefusals } : {}), ...(leaseWarnings.length ? { leaseWarnings } : {}), ...(failure ? { failure } : {}), ...(prepared ? { prepare: prepared } : {}), ...(change ? { config: change } : {}), ...(selfJudged ? { selfJudged } : {}), ...(reverts ? { reverts } : {}), ...(bounds.length ? { bounds } : {}), ...(refusals.length ? { refusals } : {}), ...(trunkGate ? { trunkGate } : {}), ...(uncommitted.length ? { uncommitted } : {}), ...(behind.length ? { behind } : {}), ...(opts.dryRun ? { dryRun: true } : {}), receipt };
  if (receipt) await Bun.write(receipt, `${JSON.stringify(landing, null, 2)}\n`);
  return landing;
}

/** NS-557: thrown inside the landing's try when the worktree could not be prepared; nothing is gated, and the landing says setup failed. */
/**
 * NS-623: whether a failed gate's lines are a stalled machine: several tests failed and every one of them is followed by bun's timeout line (bun's "this test timed out").
 * A single slow test, or a timeout beside a real failure, is a verdict on the code. Pure.
 */
export function stalledMachine(failures: string[]): boolean {
  const at = failures.flatMap((f, i) => (/(^|: )\(fail\) /.test(f) ? [i] : []));
  // A gate keeps only the tail of a task's output, so the last failure's timeout line may have been cut off.
  return at.length >= 3 && at.every((i) => i === failures.length - 1 || /timed out after \d+m?s/.test(failures[i + 1]!));
}

class SetupFailed extends Error {}
/** NS-622: thrown inside the landing's try when the batch loosens the gate and no person accepted it; nothing is gated. */
class RefusedEarly extends Error {}

/** NS-784: a subject that says nothing: a character or two, `wip` or `tmp`, or a fixup nobody squashed. One real word ("lint") says something. */
export const saysNothing = (subject: string): boolean => /^(.{0,2}|(wip|tmp|temp)\W*|(fixup|squash|amend)! .*)$/i.test(subject.trim());

export const idPrefix = (id: string) => /^([A-Za-z]+)[-_]?\d/.exec(id)?.[1] ?? id;

/**
 * The register ids a commit subject leads with (NS-419): a leading list ("NS-1, NS-2 and NS-3: ...") and the same
 * after each "; " ("NS-1: ...; NS-2: ..."). An id mentioned mid-sentence is not led with and is not returned, and
 * only ids in one of the register's own prefixes count.
 */
/** NS-493: the members a landing did not stack (a conflict, a culprit of the gate, past the batch limit), each with why. */
export function leftOut(l: Pick<Landing, "changes">): { name: string; status: ChangeResult["status"]; why: string }[] {
  return l.changes.filter((c) => c.status === "conflict" || c.status === "culprit" || c.status === "deferred").map((c) => ({ name: c.lane ?? c.name, status: c.status, why: c.detail ?? c.status }));
}

export function leadingIds(subject: string, prefixes: Set<string>): string[] {
  const ids: string[] = [];
  for (const clause of subject.split("; ")) {
    // NS-510: "A-1 A-2:" (spaces alone) is a list too, as "A-1, A-2 and A-3:" is.
    const m = /^\s*([A-Za-z]+-\d+(?:(?:\s*(?:,\s*and|,|and|&)\s*|\s+)[A-Za-z]+-\d+)*)\s*:/.exec(clause);
    if (m) ids.push(...m[1]!.match(/[A-Za-z]+-\d+/g)!.filter((id) => prefixes.has(idPrefix(id))));
  }
  return ids;
}

/** The closures a receipt proposed. Old receipts only have `closed`, which was never true unless the status is landed (NS-422). */
export function proposedOf(l: Pick<Landing, "status" | "closed" | "proposed">): string[] {
  return l.proposed ?? (l.status === "landed" ? [] : l.closed ?? []);
}

/** The closures actually applied to trunk. */
export function closedOf(l: Pick<Landing, "status" | "closed">): string[] {
  return l.status === "landed" ? l.closed ?? [] : [];
}

const FAIL_SHOWN = 8;
const TAIL_SHOWN = 3;
const isFail = (f: string) => /(^|: )\(fail\) /.test(f);
const isHeader = (f: string) => /\.(test|spec)\.[cm]?[jt]sx?:?\s*$/.test(f);

/**
 * NS-464: a failed gate's lines as a landing shows them: each "(fail) ..." line first (with the test file's header line before it, when there is one),
 * then at most a few lines of tail. The whole list stays in the receipt. `first` is the one line that names what failed, for the culprit line.
 */
export function failureDigest(failures: string[]): { lines: string[]; first: string } {
  const fails = failures.map((f, i) => ({ f, i })).filter((x) => isFail(x.f));
  const blank = (f: string) => !f.replace(/^[^:]*:\s?/, "").trim();
  if (!fails.length) {
    const real = failures.filter((f) => !blank(f));
    return { lines: failures.length > FAIL_SHOWN + TAIL_SHOWN ? [...real.slice(0, FAIL_SHOWN), `... ${real.length - FAIL_SHOWN - TAIL_SHOWN} more in the receipt`, ...real.slice(-TAIL_SHOWN)] : real, first: real[0] ?? failures[0] ?? "" };
  }
  const lines: string[] = [];
  for (const x of fails.slice(0, FAIL_SHOWN)) {
    const header = failures.slice(0, x.i).reverse().find(isHeader);
    if (header && !lines.includes(header)) lines.push(header);
    lines.push(x.f);
  }
  if (fails.length > FAIL_SHOWN) lines.push(`... ${fails.length - FAIL_SHOWN} more (fail) lines in the receipt`);
  const tail = failures.filter((f) => !isFail(f) && !blank(f)).slice(-TAIL_SHOWN);
  lines.push(...tail.filter((t) => !lines.includes(t)));
  return { lines, first: fails[0]!.f };
}

/** NS-601: the batch fails the gate because trunk does: what to say first, and what to do about it. Undefined when a branch is the cause. */
export function trunkFailure(l: Pick<Landing, "trunk" | "trunkGate">): { why: string; next: string } | undefined {
  const g = l.trunkGate;
  if (!g || g.passed) return undefined;
  const req = g.requirements.find((r) => !r.passed && !r.notRun) ?? g.requirements.find((r) => !r.passed);
  const lines = (req?.detail ?? []).map((d) => d.trim()).filter(Boolean).slice(-3).join(" · ").slice(0, 300);
  const name = req?.requirement.trim() ?? `gate ${g.name}`;
  const task = name.startsWith("repo:") ? name.slice(5) : undefined;
  return {
    why: `the gate fails on ${l.trunk} itself, before any branch: ${name}${lines ? `: ${lines}` : ""}`,
    next: `fix the gate on ${l.trunk}: run ${task ? `hs support ${task}` : `hs gate ${g.name}`} on ${l.trunk} (hs gate ${g.name} runs it all)`,
  };
}

/** The failed gate's verdicts as claims and reasons (anatomy.ts), the one render verify, gate, pins and ratchets share. */
const gateFailures = (l: Landing) => (l.gate && !l.gate.passed ? failuresOf(l.gate.evidence.verdicts.filter((v) => v.outcome !== "holds")) : []);

/** "✗ gate land failed: 2 things no longer hold" (the count comes first, the detail below). */
function gateVerdict(l: Landing): string {
  const fs = gateFailures(l);
  return fs.length ? verdictWords(`gate ${l.gate?.name}`, fs).replace(/^([✗?]) (.*?): /, "✗ $2 failed: ") : `✗ gate ${l.gate?.name} failed`;
}

/** NS-400: a lane behind trunk changes to files it also changes, in words (the dry run and a queue entry's failure say the same). */
function behindWords(l: Pick<Landing, "trunk">, b: NonNullable<Landing["behind"]>[number]): string {
  const more = (n: number, k: number) => (n > k ? `, +${n - k} more` : "");
  return `lane ${b.name} is based on ${b.base.slice(0, 8)}, behind ${l.trunk} changes to ${b.files.length} file${b.files.length === 1 ? "" : "s"} it also changes (${b.files.slice(0, 5).join(", ")}${more(b.files.length, 5)}); trunk commits: ${b.commits.slice(0, 5).join("; ")}${more(b.commits.length, 5)}; run git rebase ${l.trunk} in the lane to meet the conflicts now`;
}

/** NS-516: why a landing took nothing, as the dry run says it: each member that did not stack (a conflict names how it fails, an empty one is already on trunk), then the files trunk changed under it. */
export function whyNothing(l: Pick<Landing, "trunk" | "changes" | "behind">): string {
  const members = l.changes.filter((c) => c.status !== "stacked").map((c) => `${c.lane ?? c.name} ${c.status === "empty" ? "already on trunk" : c.status}${c.detail ? ` — ${c.detail}` : ""}`);
  return [...members, ...(l.behind ?? []).map((b) => behindWords(l, b))].join("; ");
}

export function renderLanding(l: Landing): string {
  const verdict = {
    landed: `✓ landed on ${l.trunk}: ${l.from.slice(0, 8)} → ${l.head.slice(0, 8)} (${l.strategy})${leftOut(l).length ? `; LEFT OUT: ${leftOut(l).map((o) => o.name).join(", ")}` : ""}`,
    "dry-run": `✓ would land on ${l.trunk}: ${l.from.slice(0, 8)} → ${l.head.slice(0, 8)} (${l.strategy}, dry run)`,
    "gate-failed": `${trunkFailure(l) ? `✗ ${trunkFailure(l)!.why}` : gateVerdict(l)}; ${l.trunk} stays at ${l.from.slice(0, 8)}${trunkFailure(l) ? `\nnext: ${trunkFailure(l)!.next}` : ""}`,
    "setup-failed": `✗ setup failed before the gate ran (${l.prepare?.line ?? "[land] setup"}); ${l.trunk} stays at ${l.from.slice(0, 8)}${l.prepare?.problem?.length ? `\n${l.prepare.problem.map((p) => `  ${p}`).join("\n")}` : ""}`,
    "config-refused": `✗ the batch loosens the landing gate; ${l.trunk} stays at ${l.from.slice(0, 8)} (a person approves it with --accept-config)`,
    "reverts-refused": `✗ the batch deletes ${l.reverts?.files.length ?? 0} file${l.reverts?.files.length === 1 ? "" : "s"} that ${l.trunk} touched in the last ${l.reverts?.days} days (${(l.reverts?.files ?? []).slice(0, 5).join(", ")}${(l.reverts?.files.length ?? 0) > 5 ? ", …" : ""}); ${l.trunk} stays at ${l.from.slice(0, 8)} (a person names it with --allow-reverts WHY; exit 5)`,
    refused: `✗ refused before the gate; ${l.trunk} stays at ${l.from.slice(0, 8)}`,
    "lease-refused": `✗ a change adds an item id that is inside another lane's id lease; ${l.trunk} stays at ${l.from.slice(0, 8)} (hs lease list; renumber the item, or release that lease)`,
    "ff-failed": `✗ the batch passed the gate but ${l.trunk} was not moved (${l.failure ?? "fast-forward failed"}); batch head ${l.head} (kept as refs/haystack/${l.id}): finish by hand with git merge --ff-only ${l.head} on ${l.trunk} once the cause is fixed`,
    "nothing-to-land": `✗ nothing to land; ${l.trunk} stays at ${l.from.slice(0, 8)}`,
  }[l.status];
  const lines = [verdict, ...l.changes.map((c) => `  ${c.status.padEnd(9)} ${c.name} (${c.branch}, ${c.commits} commit${c.commits === 1 ? "" : "s"})${c.detail ? ` — ${c.detail}` : ""}`)];
  if (l.rebased) {
    const r = l.rebased;
    const files = `${r.moved.slice(0, 5).join(", ")}${r.moved.length > 5 ? `, … ${r.moved.length - 5} more` : ""}`;
    lines.push(r.how === "kept"
      ? `  ${l.trunk} moved during the gate (${r.from.slice(0, 8)} → ${r.onto.slice(0, 8)}: ${files}); none of it is read by the gate, so the gated batch (${r.gated?.slice(0, 8)}) was rebased onto it and landed without gating again`
      : `  ${l.trunk} moved during the gate (${r.from.slice(0, 8)} → ${r.onto.slice(0, 8)}: ${files}); the batch was stacked on the new trunk and gated again`);
  }
  if (l.config) {
    const c = l.config;
    if (c.diff) lines.push(`  .haystack changed by this batch: the gate that ran is the integration head's`);
    for (const r of c.baselines ?? []) lines.push(`  loosened by this batch: ${r}`);
    for (const r of c.removed) lines.push(`  removed by this batch: ${r}`);
    for (const r of c.changed) lines.push(`  changed by this batch: ${r}`);
    for (const r of c.added) lines.push(`  added by this batch: ${r}`);
    if (c.accepted) lines.push(`  loosening accepted by ${c.accepted.by} at ${c.accepted.at} (--accept-config)${c.accepted.reason ? `: ${c.accepted.reason}` : ""}`);
    if (c.loosened.length && c.diff) lines.push(...c.diff.split("\n").slice(0, 80).map((d) => `    ${d}`));
  }
  if (l.reverts?.allowed) lines.push(`  deletes ${l.reverts.files.length} file${l.reverts.files.length === 1 ? "" : "s"} ${l.trunk} touched in the last ${l.reverts.days} days (${l.reverts.files.slice(0, 5).join(", ")}), named by a person: ${l.reverts.allowed.reason} (--allow-reverts)`);
  if (l.refusals?.length) lines.push(`  ${l.refusals.length} refusal${l.refusals.length === 1 ? "" : "s"} a landing would meet, each cleared separately:`, ...l.refusals.map((r, i) => `    ${i + 1}. ${r}`), "    the gate (pins, ratchets, boundaries, tests, types) was not run and may find more");
  if (l.selfJudged) lines.push(`  this batch changes hs itself (${l.selfJudged.files.join(", ")}) and .haystack, and the gate ran with the trunk's hs, which may not understand it: to judge it with the batch's hs, run ${l.selfJudged.command}`);
  const attempted = proposedOf(l);
  if (l.status === "landed") {
    if (l.closed.length) lines.push(`  closed: ${l.closed.join(" ")}`);
  } else if (attempted.length) lines.push(`  proposed (not closed; ${l.status}): ${attempted.join(" ")}`);
  for (const c of l.again ?? []) lines.push(`  read again: ${c.items.slice(0, 8).map((i) => `${i.id}${i.state === "closed" ? "" : ` (${i.state})`}`).join(" ")}${c.items.length > 8 ? ` and ${c.items.length - 8} more` : ""} name${c.items.length === 1 ? "s" : ""} ${c.spec}`);
  for (const w of l.warnings ?? []) lines.push(w.includes(" stays open: ") ? `  ${w}` : `  warning: a commit subject leads with ${w}, which is not in the register; not closed`);
  for (const r of l.leaseRefusals ?? []) lines.push(`  refused: ${r}`);
  for (const w of l.leaseWarnings ?? []) lines.push(`  warning: ${w}`);
  for (const b of l.behind ?? []) lines.push(`  warning: ${behindWords(l, b)}`);
  for (const b of l.bounds ?? []) lines.push(`  warning: ${b}`);
  for (const u of l.uncommitted ?? []) lines.push(`  warning: lane ${u.name} has uncommitted changes (${u.files.slice(0, 5).join(", ")}${u.files.length > 5 ? `, +${u.files.length - 5} more` : ""}) that a landing would not take: commit them, then predict again`);
  // NS-484: a pin, ratchet or boundary that broke says its claim and its reason; a failing task keeps its own (fail) lines (NS-464).
  lines.push(...failureLines(gateFailures(l).map(({ more: _, ...f }) => f)));
  for (const f of failureDigest((l.gate?.failures ?? []).filter((x) => /^repo:/.test(x))).lines) lines.push(`  gate: ${f}`);
  if (l.prepare?.ok) lines.push(`  ${l.prepare.line}`);
  if (l.stalled?.length) lines.push(`  the machine stalled: every failing test timed out together (${l.stalled[0]}), so the gate ran again`);
  for (const f of l.flakes ?? []) lines.push(`  flake: ${f.file} › ${f.test} failed in repo:${f.task} at a load of ${f.load} per core and passed alone (hs facts report landing-flakes)`, ...(f.why ? [`    ${f.why}`] : []));
  if (l.gateRuns > 1) lines.push(`  bisected: the gate ran ${l.gateRuns} times`);
  if (l.receipt) lines.push(`  receipt → ${l.receipt}`);
  else if (l.dryRun) lines.push(`  dry run: nothing moved, closed or recorded`);
  return lines.join("\n");
}
