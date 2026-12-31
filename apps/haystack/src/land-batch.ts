// The batch a landing works on: the lanes asked for, the worktree they are stacked in, and the register closures that land with them.
// Everything here is git and files in a scratch worktree; nothing is judged (land-judge.ts) and the trunk does not move (land.ts).

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { madeBy, mergeRuleFault, readHaystackConfig, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import type { Flake } from "./flakes.ts";
import type { GateResult } from "./gate.ts";
import { closesSay, leftProblem, noteText, trailers, type CloseNote } from "./close-note.ts";
import { makers, matching } from "./generated.ts";
import { gitOk, gitRaw, gitStrict, gitText } from "./git.ts";
import { shownProblem } from "./pins.ts";
import { idPrefix, leadingIds, STRATEGIES, type Change, type ChangeResult, type ConfigChange, type Landing, type Strategy, type FailedTest } from "./landing-record.ts";
import { commonDir, laneHere, readLanes, trunkTip } from "./lanes.ts";
import { landsOn } from "./git-trunk.ts";
import { expandSources, readRegister, type Item, type RegisterFacts } from "./register.ts";
import { planSetState } from "./register-plan.ts";
import { selfArgv } from "./self.ts";
import { slotWaited } from "./slots.ts";
import { prepareWorktree } from "./worktree.ts";

export const git = (cwd: string, ...args: string[]) => gitStrict(cwd, ...args).trim();
export const ok = gitOk;
export const lines = (text: string) => text.split("\n").filter(Boolean);
/** Paths as they are written, one to a line: git's own quoting would make two lists of one file differ. */
export const PLAIN = ["-c", "core.quotePath=off"];

/** NS-984: an answer that cannot change while a landing runs is asked for once. */
export function once<T>(ask: (key: string) => T): (key: string) => T {
  const known = new Map<string, T>();
  return (key) => {
    if (!known.has(key)) known.set(key, ask(key));
    return known.get(key)!;
  };
}

/** One commit of a change. */
export interface Commit { sha: string; merge: boolean; subject: string; message: string }

export interface LandOptions {
  /** Told, before the gate, which of its tasks have no pass on the tree that lands. */
  say?: (line: string) => void;
  into?: string;
  strategy?: string;
  dryRun?: boolean;
  /** NS-873: a dry run that says only what would be refused before the gate, and does not prepare or run it. */
  noGate?: boolean;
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

/** What a landing works on, fixed from its start. */
export interface Batch {
  ctx: RunContext;
  root: string;
  config: RunContext["config"];
  opts: LandOptions;
  strategy: Strategy;
  trunk: string;
  /** Trunk's tip when the landing began. */
  from: string;
  changes: Change[];
  id: string;
  /** Where landings keep their things, and the worktree this one stacks and gates in. */
  dir: string;
  wt: string;
  /** Git options for the merge drivers the repository declares. */
  driver: string[];
  /** Trunk's own committed config is the baseline a batch that changes .haystack is judged against (NS-388). */
  trunkConfig: RunContext["config"];
  /** NS-984: a change's branch as it was when the landing began. A commit made on it since is not in this landing. */
  tipOf(c: Change): string;
  /** Where a change left trunk. */
  forkOf(c: Change): string;
  /** Where a change's own commits begin: where it left trunk, or after what of it has landed. */
  baseOf(c: Change): string;
  /** A change's own commits, newest first; with `landed`, those of it that landed before too. */
  commitsOf(c: Change, landed?: boolean): Commit[];
  /** The files trunk and `head` differ in, a rename by its new name, with git's letter for how. */
  changed(head: string): { how: string; file: string }[];
  /** What a head changes in the gate (land-judge.ts), by head. */
  assessed: Map<string, Promise<{ cfg: RunContext["config"]; found?: ConfigChange }>>;
  /** Takes the worktree away again. */
  close(): void;
}

/** What it has found so far. The bisection replaces head, gate, change, proposed and warnings together, by what it last gated. */
export interface Found {
  results: ChangeResult[];
  head: string;
  /** The head with every change that applied, before any was thrown out. */
  whole: string;
  /** NS-873: a dry run without the gate got as far as the gate, and nothing had refused it. */
  clear?: boolean;
  gate?: GateResult;
  trunkGate?: GateResult;
  gateRuns: number;
  change?: ConfigChange;
  proposed: string[];
  warnings: string[];
  refusals: string[];
  /** NS-953: what the closes do not say of themselves, where the repository asks for it. */
  unsaid: string[];
  leaseRefusals: string[];
  leaseWarnings: string[];
  prepared?: Landing["prepare"];
  selfJudged?: Landing["selfJudged"];
  reverts?: Landing["reverts"];
  bounds: string[];
  stalls: string[];
  flakes: Flake[];
  /** NS-1106: the tests that failed in any run of the gate: the batch's, a part's, or the trunk's. */
  red: FailedTest[];
  /** A failed suite's failed files, by task. */
  failedFiles: Map<string, string[]>;
  gateMs: number[];
  firstGate?: number;
  began: number;
  slotBefore: number;
}

export const nothingFound = (from: string): Found => ({
  results: [], head: from, whole: from, gateRuns: 0, proposed: [], warnings: [], refusals: [], unsaid: [], leaseRefusals: [], leaseWarnings: [], bounds: [], stalls: [], flakes: [], red: [],
  failedFiles: new Map(), gateMs: [], began: performance.now(), slotBefore: slotWaited(),
});

/** NS-557: the worktree could not be prepared; nothing is gated, and the landing says setup failed. */
export class SetupFailed extends Error {}
/** NS-622: the batch is refused before the gate, by what git alone can tell; nothing is gated. */
export class RefusedEarly extends Error {}

/** A lane id (or its register item), else a local branch; a clone lane's commits are fetched home first. */
export async function findChange(root: string, name: string): Promise<Change | undefined> {
  const lane = (await readLanes(root)).find((l) => l.id === name || l.item === name);
  if (lane) {
    if (lane.kind === "clone" && ok(lane.path, "rev-parse", "--verify", "--quiet", lane.branch)) git(root, "fetch", "--quiet", lane.path, `+${lane.branch}:${lane.branch}`);
    return { name, branch: lane.branch, item: lane.item, lane: lane.id };
  }
  return ok(root, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`) ? { name, branch: name } : undefined;
}

/** The trunk to land on: --into, else [land] trunk, else main or master, else the current branch. */
function trunkBranch(root: string, into?: string): string {
  const on = landsOn(root, into);
  return on === "HEAD" ? git(root, "symbolic-ref", "--short", "HEAD") : on;
}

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

/** The batch, with its worktree at trunk's tip. Refuses what it can before it makes one. */
export async function openBatch(ctx: RunContext, names: string[], opts: LandOptions): Promise<Batch> {
  const { root, config } = ctx;
  const strategy = (opts.strategy ?? config.land?.strategy ?? "rebase-ff") as Strategy;
  if (!STRATEGIES.includes(strategy)) throw new Error(`unknown strategy "${strategy}" (${STRATEGIES.join(", ")})`);
  for (const [pattern, rule] of Object.entries(config.land?.merge ?? {})) {
    const fault = mergeRuleFault(pattern, rule);
    if (fault) throw new Error(`[land.merge] ${fault}`);
  }
  const trunk = trunkBranch(root, opts.into ?? config.land?.trunk);
  // NS-408: the final fast-forward rewrites the main worktree's files, so refuse before stacking or gating when it has tracked changes.
  if (!opts.dryRun && checkedOut(root) === trunk) {
    const dirty = lines(git(root, "diff", "--name-only", "HEAD"));
    if (dirty.length) throw new Error(`the main worktree has uncommitted changes to tracked files (${dirty.join(", ")}): commit or stash them, then land again`);
  }
  const changes: Change[] = [];
  for (const n of names) {
    const c = await findChange(root, n);
    const parent = gitText(root, "config", "--get", "haystack.parent");
    if (!c) throw new Error(parent ? `this folder is itself a lane, and landing moves ${parent}: cd ${parent}, then hs land ${n}` : `${n} is neither a lane (hs lane list) nor a branch`);
    changes.push(c);
  }
  // A landed lane's earlier commits are on trunk, but rebased copies have other SHAs (their commit times can differ), so merge-base cannot see that.
  // Start after the landed tip instead, or those commits are picked again and conflict as redundant (NS-409).
  const landedTips = new Map((await readLanes(root)).flatMap((l) => (l.landed ? [[l.id, l.landed.tip] as const] : [])));
  const [from, ...tips] = lines(git(root, "rev-parse", ...[trunk, ...changes.map((c) => c.branch)].map((branch) => `refs/heads/${branch}`))) as [string, ...string[]];
  const tipAt = new Map(changes.map((c, i) => [c.branch, tips[i]!]));
  const tipOf = (c: Change) => tipAt.get(c.branch)!;
  const fork = once((tip) => git(root, "merge-base", from, tip));
  const holds = once((range) => ok(root, "merge-base", "--is-ancestor", ...range.split("..")));
  const log = once((range) => git(root, "log", "-z", "--format=%h%x1f%p%x1f%s%x1f%B", range).split("\0").filter(Boolean).map((entry): Commit => {
    const [sha, parents, subject, message] = entry.split("\x1f") as [string, string, string, string];
    return { sha, merge: parents.includes(" "), subject, message };
  }));
  const forkOf = (c: Change) => fork(tipOf(c));
  const landedOf = (c: Change) => {
    const tip = c.lane ? landedTips.get(c.lane) : undefined;
    return tip && holds(`${tip}..${tipOf(c)}`) ? tip : undefined;
  };
  const baseOf = (c: Change) => landedOf(c) ?? forkOf(c);
  const commitsOf = (c: Change, landed = false) => log(`${landed ? forkOf(c) : baseOf(c)}..${tipOf(c)}`);
  const changed = once((head) => lines(git(root, ...PLAIN, "diff", "--name-status", from, head)).map((l) => ({ how: l[0]!, file: l.slice(l.lastIndexOf("\t") + 1) })));
  const id = `land-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const dir = join(commonDir(root), "haystack");
  const { wt, close } = openWorktree(root, join(dir, "integration"), id, from);
  const driver = registerDriver(wt, config, dir);
  const trunkConfig = existsSync(join(wt, ".haystack")) ? await readHaystackConfig(wt).catch(() => config) : config;
  return { ctx, root, config, opts, strategy, trunk, from, changes, id, dir, wt, driver, trunkConfig, tipOf, forkOf, baseOf, commitsOf, changed, assessed: new Map(), close };
}

/** The branch checked out at `root`, or "" where none is. */
export const checkedOut = (root: string): string => gitText(root, "symbolic-ref", "--quiet", "--short", "HEAD") ?? "";

/** A worktree at `rev`, taken away by `close`, and on a signal. */
function openWorktree(root: string, home: string, id: string, rev: string): { wt: string; close(): void } {
  const wt = join(home, id);
  mkdirSync(home, { recursive: true });
  git(root, "worktree", "add", "--quiet", "--detach", wt, rev);
  // NS-646: whose worktree this is, for `hs lane prune`.
  const pid = `${wt}.pid`;
  writeFileSync(pid, String(process.pid));
  const tidy = () => {
    const gone = ok(root, "worktree", "remove", "--force", wt);
    rmSync(wt, { recursive: true, force: true });
    rmSync(pid, { force: true });
    if (!gone) ok(root, "worktree", "prune");
  };
  const onSignal = () => (tidy(), process.exit(130));
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const close = () => {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    tidy();
  };
  return { wt, close };
}

/** Put one change on top of the integration head; leaves the worktree clean either way. */
export function stack(b: Batch, change: Change): Pick<ChangeResult, "status" | "detail"> {
  const { wt, strategy, driver } = b;
  const [base, tip] = [b.baseOf(change), b.tipOf(change)];
  const ok = (cwd: string, ...args: string[]) => gitOk(cwd, ...driver, ...args);
  const range = `${base}..${tip}`;
  let files: string[] = [];
  const clash = () => void (files = (gitRaw(wt, "diff", "--name-only", "--diff-filter=U", "-z") ?? "").split("\0").filter(Boolean));
  if (strategy === "rebase-ff") {
    // NS-494: commits whose patch is already on the stack (a lane rebased onto another lane carries its commits) are skipped, as git rebase does, by patch-id.
    const fresh = gitRaw(wt, "cherry", "HEAD", tip, base)?.split("\n").filter((l) => l.startsWith("+ ")).map((l) => l.slice(2));
    if (fresh && !fresh.length) return { status: "stacked" };
    let applied = ok(wt, "cherry-pick", "--allow-empty", ...(fresh ?? [range]));
    // NS-100: a commit that leaves nothing once its files are put together (one that only rewrote a lockfile the batch makes again) stops
    // the pick with no file to name. It is skipped, as git rebase drops it, and the pick goes on.
    while (!applied && ok(wt, "rev-parse", "--verify", "--quiet", "CHERRY_PICK_HEAD") && ok(wt, "diff", "--quiet", "HEAD")) applied = ok(wt, "cherry-pick", "--skip");
    if (applied) return { status: "stacked" };
    clash();
    ok(wt, "cherry-pick", "--abort");
  } else if (strategy === "squash") {
    if (ok(wt, "merge", "--squash", tip)) {
      const subjects = git(wt, "log", "--reverse", "--format=- %s", range);
      git(wt, "commit", "--allow-empty", "-m", `Land ${change.item ?? change.name}\n\n${subjects}`);
      return { status: "stacked" };
    }
    clash();
    git(wt, "reset", "--hard", "--quiet", "HEAD");
  } else {
    if (ok(wt, "merge", "--no-ff", "-m", `Land ${change.item ?? change.name}`, tip)) return { status: "stacked" };
    clash();
    ok(wt, "merge", "--abort");
  }
  return { status: "conflict", detail: `does not apply on the batch with ${strategy}${files.length ? `: ${files.slice(0, 5).join(", ")}${files.length > 5 ? ` and ${files.length - 5} more` : ""}` : ""}` };
}

/** Stacks every change that has something to land, in order; how each went. */
export function stackAll(b: Batch): ChangeResult[] {
  const batch = b.config.land?.batch ?? Infinity;
  return b.changes.map((c, i) => {
    const [commits, tip] = [b.commitsOf(c).length, b.tipOf(c)];
    if (i >= batch) return { ...c, commits, tip, status: "deferred", detail: `over [land] batch = ${batch}` };
    if (!commits) return { ...c, commits, tip, status: "empty", detail: `nothing on ${c.branch} that ${b.trunk} lacks` };
    return { ...c, commits, tip, ...stack(b, c) };
  });
}

/** Puts the worktree back at trunk's tip and stacks these on it; false where one does not apply without the others. */
export function restack(b: Batch, cs: Change[]): boolean {
  git(b.wt, "reset", "--hard", "--quiet", b.from);
  return cs.every((c) => stack(b, c).status === "stacked");
}

/**
 * The items a landing would close, by its changes' items and the ids their commit subjects lead with (NS-419), and what to say of the rest.
 * NS-526: a lane's --item closes on landing, unless its commits name the item only in passing ("Toward NS-461: …") and none leads with it:
 * that lane did part of the work, so the item stays open, said. Commits that never name it (a lane made for the item, its commits saying
 * what they did) still close it. Pure.
 */
export function closures(cs: (Pick<Change, "name" | "item"> & { subjects: string[] })[], items: Pick<Item, "id" | "state">[], prefixes: Set<string>): { ids: string[]; warnings: string[] } {
  const wanted: string[] = [];
  const warnings: string[] = [];
  for (const { name, item, subjects } of cs) {
    const leading = subjects.flatMap((subject) => leadingIds(subject, prefixes));
    const mentions = (id: string) => subjects.some((s) => !s.trimStart().startsWith(id) && new RegExp(`(^|[^A-Za-z0-9-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^0-9]|$)`).test(s));
    if (!item) wanted.push(name);
    else if (leading.includes(item) || !mentions(item)) wanted.push(item);
    else if (items.some((i) => i.id === item && i.state !== "closed")) warnings.push(`${item} stays open: its commits name it only in passing, none leads with it`);
    for (const id of leading) {
      if (items.some((i) => i.id === id)) wanted.push(id);
      else if (!warnings.includes(id)) warnings.push(id);
    }
  }
  return { ids: [...new Set(wanted)].filter((id) => items.some((i) => i.id === id && i.state !== "closed")), warnings };
}

/** What a stacked worktree would land: its head, the items it closes and what to say of others. */
export interface Staged { head: string; proposed: string[]; warnings: string[]; unsaid: string[] }

/** NS-953: what the commits that lead with an id say of its close, the newest that says a thing winning. */
export function notesOf(messages: string[], prefixes: Set<string>): Map<string, CloseNote> {
  const notes = new Map<string, CloseNote>();
  for (const message of messages) for (const id of leadingIds(message.split("\n", 1)[0]!, prefixes)) notes.set(id, { ...trailers(message), ...notes.get(id) });
  return notes;
}

/** What keeps a landing from closing these: each item with no trailer that says one of the two, or one whose Left names nothing. */
function unsaidOf(ids: string[], notes: Map<string, CloseNote>, facts: RegisterFacts, unshown: Map<string, string>): string[] {
  return ids.flatMap((id) => {
    const { shown, left } = notes.get(id) ?? {};
    const wrong = left && leftProblem(id, left, facts);
    if (shown && left && !wrong && !unshown.has(id)) return [];
    const why = unshown.has(id) ? `would close on a proof that is not there: ${unshown.get(id)}` : wrong ? `says "Left: ${left}", and ${wrong}` : `would close without saying ${shown ? "what was left" : left ? "what shows it" : "what shows it or what was left"}`;
    return [`${id} ${why}. The body of the commit whose subject leads with ${id} has both lines: "Shown-by: a test, or a command and what it gave" and "Left: none", or the id of the item that has the rest`];
  });
}

/** Of these items, those whose close names a test that is not there, or is switched off, in the tree at `root`: what is wrong with each. */
async function unshownIn(root: string, ids: string[], notes: Map<string, CloseNote>): Promise<Map<string, string>> {
  const all = await Promise.all(ids.map(async (id) => [id, await shownProblem(root, notes.get(id)?.shown ?? "")] as const));
  return new Map(all.flatMap(([id, why]) => (why ? [[id, why] as const] : [])));
}

/** The ids a register's items may have at the start of a subject. */
const prefixesOf = (config: HaystackConfig, items: Pick<Item, "id">[]) => new Set([...(config.register?.prefixes ?? []), ...items.map((i) => idPrefix(i.id))]);

/** What a landing of the lane that `root` is would refuse for its close, said before the landing (NS-1008); nothing outside a lane, or where it has no commit yet. */
export async function unsaidHere(root: string, config: HaystackConfig): Promise<string[]> {
  if (!closesSay(root, config)) return [];
  const id = await laneHere(root);
  // A lane that is a clone does not hold the list it is in: the checkout it was made from does.
  const lane = id && (await readLanes(gitText(root, "config", "--get", "haystack.parent") || root)).find((l) => l.id === id);
  if (!lane) return [];
  const messages = (gitText(root, "log", "-z", "--format=%B", `${trunkTip(root, config.land?.trunk)}..HEAD`) ?? "").split("\0").filter(Boolean);
  if (!messages.length) return [];
  const facts = await readRegister(root, config.register);
  const prefixes = prefixesOf(config, facts.items);
  const { ids } = closures([{ name: lane.id, item: lane.item, subjects: messages.map((m) => m.split("\n", 1)[0]!) }], facts.items, prefixes);
  const notes = notesOf(messages, prefixes);
  return unsaidOf(ids, notes, facts, await unshownIn(root, ids, notes));
}

/**
 * NS-397: the closures as a commit on the worktree's head, so the gate judges the very revision that is published. Used by the full batch
 * and by every bisect trial, so each tested subset carries only its own closures. `head` is the worktree's, where the caller knows it.
 */
export async function stage(b: Batch, cs: Change[], head?: string): Promise<Staged> {
  const facts = await readRegister(b.wt, b.config.register);
  const { items } = facts;
  const prefixes = prefixesOf(b.config, items);
  const said = (c: Change) => b.commitsOf(c, true).map((m) => m.message);
  const { ids: led, warnings } = closures(cs.map((c) => ({ ...c, subjects: said(c).map((m) => m.split("\n", 1)[0]!) })), items, prefixes);
  const notes = notesOf(cs.flatMap(said), prefixes);
  // An item is not done by a proof that is not there: it stays open, and where a close has to say what shows it, nothing lands.
  const unshown = await unshownIn(b.wt, led, notes);
  const strict = closesSay(b.wt, b.config);
  const ids = led.filter((id) => !unshown.has(id));
  if (!strict) warnings.push(...[...unshown].map(([id, why]) => `${id} stays open: ${why}`));
  for (const id of ids) {
    const patch = await planSetState(b.wt, b.config.register, id, "closed", undefined, noteText(notes.get(id) ?? {}));
    await Bun.write(join(b.wt, patch.path), patch.next);
    git(b.wt, "add", "--", patch.path);
  }
  if (ids.length) git(b.wt, "commit", "--quiet", "-m", `Land ${ids.join(" ")}: close ${ids.length === 1 ? "its register item" : "their register items"}`);
  return { head: ids.length || !head ? git(b.wt, "rev-parse", "HEAD") : head, proposed: ids, warnings, unsaid: strict ? unsaidOf(led, notes, facts, unshown) : [] };
}

/**
 * NS-557: the worktree gets the dependency setup the repository declares, once, before the gate's first requirement.
 * (A bisect trial only resets tracked files, which leaves what this made in place, so it needs no second run.)
 */
export function prepare(b: Batch, f: Found): void {
  const { land, adopt } = b.config;
  const prep = { link: land?.link ?? (land?.setup ? undefined : adopt?.link), setup: land?.setup ?? (land?.link ? undefined : adopt?.setup) };
  if (!prep.link?.length && !prep.setup) return;
  const t0 = performance.now();
  const p = prepareWorktree(b.root, b.wt, prep, land?.link || land?.setup ? "land" : "adopt");
  const ms = Math.round(performance.now() - t0);
  const took = `${(ms / 1000).toFixed(1)}s`;
  const line = `prepare: ${[...p.did.filter((d) => d.startsWith("linked ")), ...(prep.setup && p.ok ? [`setup ${took}`] : [])].join(", ") || "nothing to do"}`;
  console.error(p.ok ? line : `prepare: setup failed (${took})`);
  f.prepared = { line: p.ok ? line : `setup failed after ${took}`, ms, ok: p.ok, ...(p.problem ? { problem: p.problem } : {}) };
  if (!p.ok) throw new SetupFailed();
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

/** NS-681: what the batch's files generate, made on the batch itself; the gate then judges the very files that land. The head after that. */
export function remake(b: Batch, f: Found, head: string): string {
  if (head === b.from) return head;
  const { made, problem } = makeAgain(b.wt, b.config);
  if (problem) {
    f.prepared = { ...f.prepared, line: problem[0]!, ms: f.prepared?.ms ?? 0, ok: false, problem };
    throw new SetupFailed();
  }
  if (!made.length) return head;
  console.error(`made again: ${made.join(", ")}`);
  return git(b.wt, "rev-parse", "HEAD");
}
