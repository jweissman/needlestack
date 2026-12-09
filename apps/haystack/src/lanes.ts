// Lanes: one piece of work as a branch with a working copy. Haystack adopts the
// worktrees that already exist and makes new ones: an isolated clone for small
// repositories, a git worktree above the threshold. State lives in
// <git common dir>/haystack/lanes.json and is never committed.

import { existsSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { releaseLeases } from "./leases.ts";

export type LaneKind = "clone" | "worktree" | "adopted";

export interface Lane {
  id: string;
  kind: LaneKind;
  branch: string;
  path: string;
  base: string;
  item?: string;
  created: string;
  /** Set by hs land (NS-258): what the lane's branch held when a landing took it onto trunk. */
  landed?: LandedMark;
}

export interface LandedMark {
  at: string;
  /** The landing receipt id, and the trunk commit the landing produced. */
  landing: string;
  trunk: string;
  sha: string;
  /** The lane branch's tip that landed: commits after it are new work. */
  tip: string;
}

export interface LaneView extends Lane {
  /** False for a worktree git knows that no one has claimed as a lane. */
  claimed: boolean;
  /** Commits on the lane since its base, and on trunk since that base. */
  ahead?: number;
  behind?: number;
  missing?: boolean;
  /** The recorded item's register state, when the register has it (NS-415). */
  itemState?: string;
  /** Set when `hs lane rm` can take the lane without losing work: its item is closed, or its commits landed. */
  done?: "item closed" | "landed";
}

export interface LaneOptions {
  trunk?: string;
  /** Isolated clones below this many MB, worktrees at or above. */
  cloneUnderMb?: number;
}

export const CLONE_UNDER_MB = 10;

/**
 * The lane whose working copy this is (NS-438): a clone knows itself (haystack.lane, set by `hs lane new`), every other
 * lane is found by its path in lanes.json.
 */
export async function laneHere(root: string): Promise<string | undefined> {
  const own = Bun.spawnSync(["git", "config", "--get", "haystack.lane"], { cwd: root, stdout: "pipe", stderr: "pipe" }).stdout.toString().trim();
  if (own) return own;
  const real = (p: string) => {
    try {
      return realpathSync(resolve(p));
    } catch {
      return resolve(p);
    }
  };
  return (await readLanes(root)).find((l) => real(l.path) === real(root))?.id;
}

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}

function tryGit(cwd: string, ...args: string[]): string | undefined {
  try {
    return git(cwd, ...args);
  } catch {
    return undefined;
  }
}

/** The shared .git directory, the same from the main checkout and every worktree. */
export function commonDir(root: string): string {
  const dir = git(root, "rev-parse", "--git-common-dir").trim();
  return isAbsolute(dir) ? dir : resolve(root, dir);
}

const stateFile = (root: string) => join(commonDir(root), "haystack", "lanes.json");

/**
 * Where new lanes live: outside .git (agents' tools refuse to write anywhere under .git: "sensitive
 * file") and outside the working tree (a nested copy's tests would be found twice). One folder per
 * repository under the system temp dir, or HAYSTACK_LANES.
 */
export function lanesHome(root: string): string {
  const common = commonDir(root);
  const repo = basename(resolve(common, ".."));
  const tag = new Bun.CryptoHasher("sha256").update(common).digest("hex").slice(0, 8);
  return join(process.env.HAYSTACK_LANES ?? join(tmpdir(), "haystack-lanes"), `${repo}-${tag}`);
}

export async function readLanes(root: string): Promise<Lane[]> {
  const file = Bun.file(stateFile(root));
  return (await file.exists()) ? ((await file.json()) as { lanes: Lane[] }).lanes : [];
}

async function writeLanes(root: string, lanes: Lane[]) {
  await Bun.write(stateFile(root), `${JSON.stringify({ lanes }, null, 2)}\n`);
}

export const laneBranch = (id: string) => `lane/${id.toLowerCase()}`;

/** The trunk lanes branch from: the configured one, else main, else the current HEAD. */
export function trunkOf(root: string, trunk?: string): string {
  if (trunk) return trunk;
  return tryGit(root, "rev-parse", "--verify", "--quiet", "refs/heads/main") ? "main" : "HEAD";
}

/** Repository size in bytes: packed and loose objects plus the tracked tree at HEAD. */
export function repoBytes(root: string): number {
  const counts = Object.fromEntries(
    git(root, "count-objects", "-v")
      .trim()
      .split("\n")
      .map((l) => l.split(": ") as [string, string]),
  );
  const objects = (Number(counts["size-pack"] ?? 0) + Number(counts.size ?? 0)) * 1024;
  const tree = (tryGit(root, "ls-tree", "-r", "-l", "HEAD") ?? "")
    .split("\n")
    .reduce((sum, line) => sum + (Number(line.split(/\s+/)[3]) || 0), 0);
  return objects + tree;
}

interface Worktree {
  path: string;
  head: string;
  branch?: string;
}

/** Worktrees git knows, except the main checkout. */
export function worktrees(root: string): Worktree[] {
  const all = git(root, "worktree", "list", "--porcelain")
    .trim()
    .split("\n\n")
    .map((block) => {
      const field = (k: string) => block.split("\n").find((l) => l.startsWith(`${k} `))?.slice(k.length + 1);
      return { path: field("worktree")!, head: field("HEAD") ?? "", branch: field("branch")?.replace(/^refs\/heads\//, "") };
    });
  return all.slice(1);
}

const ok = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" }).exitCode === 0;

const count = (cwd: string, range: string) => Number(tryGit(cwd, "rev-list", "--count", range)?.trim() ?? NaN);

/** Every lane: those Haystack recorded plus unclaimed worktrees, with ahead/behind trunk. */
export async function listLanes(root: string, opts: LaneOptions = {}): Promise<LaneView[]> {
  const trunk = trunkOf(root, opts.trunk);
  const lanes = await readLanes(root);
  // Compare real paths: on macOS a lane recorded under /var/folders is the worktree git lists under /private/var (NS-259).
  const real = (p: string) => {
    try {
      return realpathSync(resolve(p));
    } catch {
      return resolve(p);
    }
  };
  const known = new Set(lanes.map((l) => real(l.path)));
  const views: LaneView[] = lanes.map((l) => ({ ...l, claimed: true }));
  for (const w of worktrees(root)) {
    if (known.has(real(w.path))) continue;
    const base = tryGit(root, "merge-base", trunk, w.head)?.trim() ?? "";
    views.push({ id: w.branch ?? w.path, kind: "worktree", branch: w.branch ?? "", path: w.path, base, created: "", claimed: false });
  }
  for (const v of views) {
    if (!existsSync(v.path)) {
      v.missing = true;
      continue;
    }
    if (!v.base) continue;
    v.ahead = count(v.path, `${v.base}..HEAD`);
    // A landed lane's commits are on trunk (cherry-picked, squashed or merged): only what came after the landed tip is ahead.
    if (v.landed && ok(v.path, "merge-base", "--is-ancestor", v.landed.tip, "HEAD")) v.ahead = count(v.path, `${v.landed.tip}..HEAD`);
    v.behind = count(root, `${v.base}..${trunk}`);
  }
  return views;
}

/** Add each lane's item state and its done mark (NS-415). `states` maps item id to register state. Removes nothing. */
export function annotateLanes(views: LaneView[], states: Map<string, string>): LaneView[] {
  for (const v of views) {
    const state = v.item ? states.get(v.item) : undefined;
    if (state) v.itemState = state;
    if (v.claimed && state === "closed") v.done = "item closed";
    else if (v.claimed && v.landed && v.ahead === 0) v.done = "landed";
  }
  return views;
}

/** Record that hs land took these lanes' branches onto trunk, so they stop showing as ahead (NS-258). */
export async function markLanded(root: string, marks: Record<string, LandedMark>): Promise<void> {
  const lanes = await readLanes(root);
  if (!lanes.some((l) => marks[l.id])) return;
  await writeLanes(root, lanes.map((l) => (marks[l.id] ? { ...l, landed: marks[l.id] } : l)));
}

/** Make a lane: branch lane/<id> from trunk, and a working copy chosen by repository size. */
export async function newLane(root: string, id: string, opts: LaneOptions & { from?: string; path?: string; item?: string } = {}): Promise<Lane> {
  const lanes = await readLanes(root);
  if (lanes.some((l) => l.id === id)) throw new Error(`lane ${id} exists`);
  const branch = laneBranch(id);
  const base = git(root, "rev-parse", "--verify", `${opts.from ?? trunkOf(root, opts.trunk)}^{commit}`).trim();
  const path = resolve(opts.path ?? join(lanesHome(root), id.toLowerCase()));
  if (existsSync(path)) throw new Error(`${path} exists`);
  const small = repoBytes(root) < (opts.cloneUnderMb ?? CLONE_UNDER_MB) * 1024 * 1024;
  git(root, "branch", branch, base);
  mkdirSync(dirname(path), { recursive: true });
  if (small) {
    // An isolated clone with no remote: the agent never touches the real .git (hooks, config, remotes).
    git(root, "clone", "--quiet", "--local", "--no-checkout", root, path);
    git(path, "remote", "remove", "origin");
    // The clone's .git is its own: tell it whose lane it is and where the shared state (id leases, NS-438) lives.
    git(path, "config", "haystack.lane", id);
    git(path, "config", "haystack.parent", root);
    git(path, "checkout", "--quiet", "-b", branch, base);
  } else git(root, "worktree", "add", "--quiet", path, branch);
  // A lane lives outside the repository, so installed dependencies no longer resolve from it: share them (NS-178).
  if (existsSync(join(root, "node_modules")) && !existsSync(join(path, "node_modules"))) symlinkSync(join(root, "node_modules"), join(path, "node_modules"));
  const lane: Lane = { id, kind: small ? "clone" : "worktree", branch, path, base, item: opts.item, created: new Date().toISOString() };
  await writeLanes(root, [...lanes, lane]);
  return lane;
}

/** Claim an existing worktree as a lane. */
export async function adoptLane(root: string, path: string, opts: LaneOptions & { item?: string; id?: string } = {}): Promise<Lane> {
  const w = worktrees(root).find((t) => resolve(t.path) === resolve(path));
  if (!w) throw new Error(`${path} is not a worktree of this repository (git worktree list)`);
  if (!w.branch) throw new Error(`${path} has a detached HEAD; check out a branch first`);
  const lanes = await readLanes(root);
  const id = opts.id ?? opts.item ?? w.branch;
  if (lanes.some((l) => l.id === id || resolve(l.path) === resolve(w.path))) throw new Error(`${path} is already lane ${id}`);
  const base = git(root, "merge-base", trunkOf(root, opts.trunk), w.head).trim();
  const lane: Lane = { id, kind: "adopted", branch: w.branch, path: w.path, base, item: opts.item, created: new Date().toISOString() };
  await writeLanes(root, [...lanes, lane]);
  return lane;
}

/**
 * Remove a lane's working copy and forget it. An adopted worktree belongs to
 * whoever made it, so it is only released. The branch is kept unless asked.
 */
export async function removeLane(root: string, id: string, opts: { deleteBranch?: boolean; force?: boolean } = {}): Promise<Lane> {
  const lanes = await readLanes(root);
  const lane = lanes.find((l) => l.id === id);
  if (!lane) throw new Error(`no lane ${id}`);
  if (lane.kind === "worktree" && existsSync(lane.path)) git(root, "worktree", "remove", ...(opts.force ? ["--force"] : []), lane.path);
  if (lane.kind === "clone" && existsSync(lane.path)) {
    if (!opts.force && tryGit(lane.path, "status", "--porcelain")?.trim()) throw new Error(`${lane.path} has uncommitted changes; use --force`);
    // A clone's commits live only in the clone until they are fetched: bring them home before deleting it.
    if (tryGit(lane.path, "rev-parse", "--verify", lane.branch)) git(root, "fetch", "--quiet", lane.path, `+${lane.branch}:${lane.branch}`);
    rmSync(lane.path, { recursive: true, force: true });
  }
  if (opts.deleteBranch && lane.kind !== "adopted") git(root, "branch", "-D", lane.branch);
  await writeLanes(root, lanes.filter((l) => l !== lane));
  await releaseLeases(root, lane.id);
  return lane;
}

export function renderLanes(lanes: LaneView[]): string {
  if (!lanes.length) return "no lanes — hs lane new ID, or hs lane adopt PATH";
  return lanes
    .map((l) => {
      const where = l.missing ? "missing" : `+${l.ahead ?? "?"} -${l.behind ?? "?"}${l.landed && l.ahead === 0 ? " landed" : ""}`;
      const kind = l.claimed ? l.kind : "unclaimed";
      const item = `${l.item ?? "-"}${l.itemState ? ` ${l.itemState}` : ""}`;
      return `${l.id.padEnd(16)} ${kind.padEnd(9)} ${where.padEnd(10)} ${item.padEnd(16)} ${(l.done ? `done: ${l.done}` : "").padEnd(18)} ${l.branch.padEnd(20)} ${l.path}`.replace(/ +$/, "");
    })
    .join("\n");
}
