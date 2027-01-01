// Lanes: one piece of work as a branch with a working copy. Haystack adopts the
// worktrees that already exist and makes new ones: an isolated clone for small
// repositories, a git worktree above the threshold. State lives in
// <git common dir>/haystack/lanes.json and is never committed.

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { commonDirOf, memoized } from "./gitmemo.ts";
import { releaseLeases } from "./leases.ts";
import { trunkOf, trunkTip } from "./git-trunk.ts";
import { withLock } from "./lock.ts";
import { gitLater, gitOk, gitRaw, gitStrict, gitText } from "./git.ts";
import { linkDependencies } from "./worktree.ts";
import { commonDir, keepLandedTip, readLanes, stateFile, type LandedMark, type Lane, type LaneKind } from "./lane-state.ts";

export interface LaneView extends Lane {
  /** False for a worktree git knows that no one has claimed as a lane. */
  claimed: boolean;
  /** Commits on the lane since its base, and on trunk since that base. */
  ahead?: number;
  behind?: number;
  missing?: boolean;
  /** The recorded item's register state, when the register has it (NS-415). */
  itemState?: string;
  /** Set when `hs lane remove` can take the lane without losing work: its item is closed, or its commits landed. */
  done?: "item closed" | "landed";
}

export interface LaneOptions {
  /** Only which lanes there are: no git is asked how far each is ahead or behind. */
  uncounted?: boolean;
  trunk?: string;
  /** Isolated clones below this many MB, worktrees at or above. */
  cloneUnderMb?: number;
  /** [lanes] root (NS-452): where new lanes go; relative to the repository root, `~` expanded. */
  lanesRoot?: string;
  /** NS-531: only the lanes hs recorded, with `ahead` and no `behind` or unclaimed worktrees, stopping at the first lane that is ahead: what `hs next` prints, at a fraction of the git calls. */
  claimedAhead?: boolean;
}

export const CLONE_UNDER_MB = 10;

/**
 * The lane whose working copy this is (NS-438): a clone knows itself (haystack.lane, set by `hs lane add`), every other
 * lane is found by its path in lanes.json.
 */
export async function laneHere(root: string): Promise<string | undefined> {
  const own = (gitText(root, "config", "--get", "haystack.lane") ?? "");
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

const git = gitStrict;
export { commonDir, readLanes, trunkOf, trunkTip };
export type { LandedMark, Lane, LaneKind };
const tryGit = gitRaw;

/** NS-646: where landings check their batches (throwaway worktrees); never lanes. */
export const integrationDir = (root: string) => join(commonDir(root), "haystack", "integration");

/** Remove integration worktrees no live landing holds (a landing writes <id>.pid beside its worktree; <id>-rebase belongs to <id>). Returns what it removed. */
export function pruneIntegration(root: string): string[] {
  const dir = integrationDir(root);
  const live = (id: string) => {
    try {
      process.kill(Number(readFileSync(join(dir, `${id.replace(/-rebase$/, "")}.pid`), "utf8")), 0);
      return true;
    } catch {
      return false;
    }
  };
  const gone: string[] = [];
  for (const e of existsSync(dir) ? readdirSync(dir) : []) {
    if (e.endsWith(".pid") || live(e)) continue;
    gitOk(root, "worktree", "remove", "--force", join(dir, e));
    rmSync(join(dir, e), { recursive: true, force: true });
    rmSync(join(dir, `${e}.pid`), { force: true });
    gone.push(e);
  }
  gitOk(root, "worktree", "prune");
  return gone;
}

/**
 * Where new lanes live (NS-452), a steady folder rather than $TMPDIR (macOS cleans that while an agent works):
 * [lanes] root if configured (relative to the repository root, `~` expanded), else HAYSTACK_LANES (one folder per
 * repository inside it; tests point it into their own temp dir), else the sibling folder <repo>.lanes next to the
 * repository. Never inside .git (agents' tools refuse to write anywhere under .git: "sensitive file") and never
 * inside the working tree (a nested copy's tests would be found twice). Lanes made under an older root are found
 * through lanes.json (each lane records its path), so changing this moves new lanes only.
 */
export function lanesHome(root: string, configured?: string): string {
  const common = commonDir(root);
  const top = resolve(common, "..");
  if (configured) return resolve(top, configured === "~" ? homedir() : configured.startsWith("~/") ? join(homedir(), configured.slice(2)) : configured);
  if (process.env.HAYSTACK_LANES) {
    const tag = new Bun.CryptoHasher("sha256").update(common).digest("hex").slice(0, 8);
    return join(process.env.HAYSTACK_LANES, `${basename(top)}-${tag}`);
  }
  return join(dirname(top), `${basename(top)}.lanes`);
}

/** Changes the record of lanes as it is now: a working copy takes seconds to make, and what another made meanwhile was written over (NS-1122). */
const changeLanes = (root: string, change: (lanes: Lane[]) => Lane[]) =>
  withLock(root, "lanes", async () => void (await Bun.write(stateFile(root), `${JSON.stringify({ lanes: change(await readLanes(root)) }, null, 2)}\n`)));

export const laneBranch = (id: string) => `lane/${id.toLowerCase()}`;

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

/** The worktree-list job for `prefetch`; `worktrees` finds it (NS-773). */
export const worktreesJob = { worktrees: { args: ["worktree", "list", "--porcelain"], parse: (o: string) => o } };

/** Worktrees git knows, except the main checkout. */
export function worktrees(root: string): Worktree[] {
  const all = (memoized(root, "worktrees", () => git(root, ...worktreesJob.worktrees.args)) ?? git(root, ...worktreesJob.worktrees.args))
    .trim()
    .split("\n\n")
    .map((block) => {
      const field = (k: string) => block.split("\n").find((l) => l.startsWith(`${k} `))?.slice(k.length + 1);
      return { path: field("worktree")!, head: field("HEAD") ?? "", branch: field("branch")?.replace(/^refs\/heads\//, "") };
    });
  return all.slice(1);
}

const ok = gitOk;

const count = (cwd: string, range: string) => Number(tryGit(cwd, "rev-list", "--count", range)?.trim() ?? NaN);

/** Every lane: those Haystack recorded plus unclaimed worktrees, with ahead/behind trunk. */
export async function listLanes(root: string, opts: LaneOptions = {}): Promise<LaneView[]> {
  const lanes = await readLanes(root);
  if (opts.claimedAhead && !lanes.length) return [];
  const trunk = trunkTip(root, opts.trunk);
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
  const integration = real(integrationDir(root));
  for (const w of opts.claimedAhead ? [] : worktrees(root)) {
    if (known.has(real(w.path)) || real(w.path).startsWith(`${integration}/`)) continue;
    views.push({ id: w.branch ?? w.path, kind: "worktree", branch: w.branch ?? "", path: w.path, base: w.head, created: "", claimed: false });
  }
  if (opts.uncounted) return views.map((v) => (v.claimed ? v : { ...v, base: "" }));
  const measure = async (v: LaneView) => {
    if (!v.claimed) v.base = (await gitLater(root, "merge-base", trunk, v.base))?.trim() ?? "";
    if (!existsSync(v.path)) return void (v.missing = true);
    if (!v.base) return;
    // NS-773: two lanes cut from one commit are as far behind: asked once.
    const counted = (cwd: string, range: string) => memoized(cwd, `rev-list\0${range}`, async () => Number((await gitLater(cwd, "rev-list", "--count", range))?.trim() ?? NaN));
    // A landed lane's commits are on trunk (cherry-picked, squashed or merged): only what came after the landed tip is ahead.
    const from = v.landed && (await gitLater(v.path, "merge-base", "--is-ancestor", v.landed.tip, "HEAD")) !== undefined ? v.landed.tip : v.base;
    // NS-785: a lane that was rebased, or whose name an earlier lane had, holds trunk's commits since its recorded base: they are not its own.
    if (trunk !== "HEAD" && commonDirOf(v.path) === commonDirOf(root)) {
      const sides = (await gitLater(v.path, "rev-list", "--left-right", "--count", `${trunk}...HEAD`, `^${from}`))?.trim().split("\t").map(Number);
      return void ([v.behind, v.ahead] = [opts.claimedAhead ? undefined : (sides?.[0] ?? NaN), sides?.[1] ?? NaN]);
    }
    [v.ahead, v.behind] = await Promise.all([counted(v.path, `${from}..HEAD`), opts.claimedAhead ? undefined : counted(root, `${v.base}..${trunk}`)]);
    memoized(v.path, `ahead\0${from}`, () => v.ahead); // NS-773: stats counts the same commits of a clone
  };
  if (opts.claimedAhead) {
    for (const v of views) if ((await measure(v), v.ahead)) break; // the first lane ahead is the answer `hs next` prints (NS-531)
    return views;
  }
  // Four lanes at once: git answers each by itself, and waiting for one before asking of the next took 0.9 s for three (NS-728).
  const waiting = [...views];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let v = waiting.shift(); v; v = waiting.shift()) await measure(v); }));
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
  await changeLanes(root, (now) => now.map((l) => (marks[l.id] ? { ...l, landed: marks[l.id] } : l)));
}

/** Where a lane put on `tip` leaves the trunk: all it has beyond that lands with it, so that is what it is counted from (NS-985). `on` is said where it is elsewhere (NS-988). */
export function cutFrom(root: string, trunk: string, tip: string): Pick<Lane, "base" | "on"> {
  const base = tryGit(root, "merge-base", trunk, tip)?.trim() || tip;
  return base === tip ? { base } : { base, on: tip };
}

/** The commits these lanes are put on now (hs lane onto). */
export async function setBases(root: string, tips: ReadonlyMap<string, string>, trunk: string): Promise<void> {
  await changeLanes(root, (now) => now.map(({ on, ...l }) => {
    const tip = tips.get(l.id);
    return { ...l, ...(tip ? cutFrom(root, trunk, tip) : on ? { on } : {}) };
  }));
}

/** The patterns of a sparse checkout without these paths (NS-563), or why one is not a path inside the repository. */
export function sparsePatterns(without: string[]): string[] {
  return ["/*", ...without.map((p) => {
    const clean = p.replace(/^\.?\/+|\/+$/g, "");
    if (!clean || clean.split("/").includes("..") || /[*?[\]!\\\n]/.test(clean)) throw new Error(`[lanes] without ${JSON.stringify(p)}: a path inside the repository, relative to its root, such as "assets"`);
    return `!/${clean}`;
  })];
}

/** Make a lane: branch lane/<id> from trunk, and a working copy chosen by repository size. */
export async function newLane(root: string, id: string, opts: LaneOptions & { from?: string; path?: string; item?: string; /** Paths the working copy is made without. */ without?: string[] } = {}): Promise<Lane> {
  // hs land help is the page of hs land, with an exit code of 0: a script read it as a gate that passed.
  if (id.toLowerCase() === "help") throw new Error("a lane cannot be called help: hs land help would print a page and land nothing");
  const lanes = await readLanes(root);
  const patterns = opts.without?.length ? sparsePatterns(opts.without) : undefined;
  // The files left out are never written: the index is filled only once git knows which they are. git keeps the choice for this copy alone.
  const thin = () => (git(path, "sparse-checkout", "set", "--no-cone", ...patterns!), git(path, "read-tree", "-mu", "HEAD"));
  if (lanes.some((l) => l.id === id)) throw new Error(`lane ${id} exists`);
  const branch = laneBranch(id);
  const trunk = trunkOf(root, opts.trunk);
  const tip = git(root, "rev-parse", "--verify", `${opts.from ?? trunk}^{commit}`).trim();
  const cut = opts.from ? cutFrom(root, trunk, tip) : { base: tip };
  const path = resolve(opts.path ?? join(lanesHome(root, opts.lanesRoot), id.toLowerCase()));
  if (existsSync(path)) throw new Error(`${path} exists`);
  const limit = (opts.cloneUnderMb ?? CLONE_UNDER_MB) * 1024 * 1024;
  const small = limit > 0 && repoBytes(root) < limit;
  git(root, "branch", branch, tip);
  mkdirSync(dirname(path), { recursive: true });
  if (small) {
    // An isolated clone with no remote: the agent never touches the real .git (hooks, config, remotes).
    // The clone's .git is its own: tell it whose lane it is and where the shared state (id leases, NS-438) lives.
    // A clone does not take the repository's own settings: who commits here has to come along, or the lane's commits are in another name.
    const who = ["user.name", "user.email", "user.signingkey", "commit.gpgsign", "gpg.format"].flatMap((k) => { const v = gitText(root, "config", "--local", "--get", k); return v ? ["-c", `${k}=${v}`] : []; });
    git(root, "clone", "--quiet", "--local", "--no-checkout", "-c", `haystack.lane=${id}`, "-c", `haystack.parent=${root}`, ...who, root, path);
    git(path, "remote", "remove", "origin");
    if (patterns) {
      git(path, "update-ref", `refs/heads/${branch}`, tip);
      git(path, "symbolic-ref", "HEAD", `refs/heads/${branch}`);
      thin();
    } else git(path, "checkout", "--quiet", "-b", branch, tip);
  } else {
    git(root, "worktree", "add", "--quiet", ...(patterns ? ["--no-checkout"] : []), path, branch);
    if (patterns) thin();
  }
  // A lane lives outside the repository, so installed dependencies no longer resolve from it: share them (NS-178), its workspace packages excepted (NS-810).
  if (existsSync(join(root, "node_modules")) && !existsSync(join(path, "node_modules"))) linkDependencies(root, path, "node_modules");
  const lane: Lane = { id, kind: small ? "clone" : "worktree", branch, path, ...cut, item: opts.item, created: new Date().toISOString(), ...(patterns ? { without: opts.without } : {}) };
  await changeLanes(root, (now) => [...now, lane]);
  return lane;
}

/** A lane is adopted once; asked again with an item, it takes the item and keeps its name (NS-1024). */
async function givenItem(root: string, there: Lane, path: string, asked: { item?: string; id?: string }): Promise<Lane> {
  if (asked.id && asked.id !== there.id) throw new Error(`${path} is already lane ${there.id}, and a lane keeps its name`);
  if (!asked.item) throw new Error(`${path} is already lane ${there.id}; --item I gives it an item`);
  const lane: Lane = { ...there, item: asked.item };
  await changeLanes(root, (now) => now.map((l) => (l.id === there.id ? lane : l)));
  return lane;
}

/** Claim an existing worktree as a lane. */
export async function adoptLane(root: string, path: string, opts: LaneOptions & { item?: string; id?: string } = {}): Promise<Lane> {
  const lanes = await readLanes(root);
  const there = lanes.find((l) => resolve(l.path) === resolve(path));
  if (there) return givenItem(root, there, path, opts);
  const w = worktrees(root).find((t) => resolve(t.path) === resolve(path));
  if (!w) throw new Error(`${path} is not a worktree of this repository (git worktree list)`);
  if (!w.branch) throw new Error(`${path} has a detached HEAD; check out a branch first`);
  const id = opts.id ?? opts.item ?? w.branch;
  const taken = lanes.find((l) => l.id === id);
  if (taken) throw new Error(`there is a lane ${id} already, at ${taken.path}: name this one with --id`);
  const base = git(root, "merge-base", trunkOf(root, opts.trunk), w.head).trim();
  const lane: Lane = { id, kind: "adopted", branch: w.branch, path: w.path, base, item: opts.item, created: new Date().toISOString() };
  await changeLanes(root, (now) => [...now, lane]);
  return lane;
}

/** The landing receipts that name this lane's branch, newest first (NS-453). Unreadable receipts are skipped. */
function receiptsFor(root: string, lane: Lane): { id: string; at: string; status: string; tips: string[] }[] {
  const dir = join(commonDir(root), "haystack", "landings");
  if (!existsSync(dir)) return [];
  const out: { id: string; at: string; status: string; tips: string[] }[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    try {
      const l = JSON.parse(readFileSync(join(dir, f), "utf8")) as { id: string; at: string; status: string; changes?: { branch?: string; lane?: string; tip?: string }[] };
      const mine = (l.changes ?? []).filter((c) => c.branch === lane.branch || c.lane === lane.id);
      if (mine.length) out.push({ id: l.id, at: l.at, status: l.status, tips: mine.map((c) => c.tip ?? "") });
    } catch {}
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * NS-453: why deleting this lane's branch would lose work, or undefined when it is safe. Safe means the branch
 * holds nothing trunk lacks, or a landing that moved trunk took its tip (a later commit is not covered).
 */
/** How many commits a branch has that the trunk lacks; 0 where there is no such branch. */
export const aheadOf = (root: string, branch: string, trunk?: string): number => count(root, `${trunkOf(root, trunk)}..${branch}`) || 0;
export const trunkName = trunkOf;

function unlandedReason(root: string, lane: Lane, trunk: string): string | undefined {
  const tip = tryGit(root, "rev-parse", "--verify", "--quiet", `refs/heads/${lane.branch}`)?.trim();
  if (!tip) return undefined;
  if (ok(root, "merge-base", "--is-ancestor", tip, trunk)) return undefined;
  const receipts = receiptsFor(root, lane);
  const landed = receipts.filter((r) => r.status === "landed");
  if (lane.landed && ok(root, "merge-base", "--is-ancestor", tip, lane.landed.tip)) return undefined;
  if (landed.some((r) => r.tips.includes(tip))) return undefined;
  // NS-700: every patch is on trunk already, whoever landed it (a lane stacked on this one, a person). git cherry does not see merges, so one of those is not covered.
  const patches = tryGit(root, "cherry", trunk, tip)?.trim();
  if (patches && !/^\+/m.test(patches) && !tryGit(root, "rev-list", "--merges", `${trunk}..${tip}`)?.trim()) return undefined;
  const last = receipts[0];
  const n = count(root, `${trunk}..${tip}`);
  const what = last ? `its last landing (${last.id}) is ${last.status}` : "it has never been landed";
  return `branch ${lane.branch} has ${Number.isNaN(n) ? "commits" : `${n} commit(s)`} that ${trunk} lacks and no landed receipt covers: ${what}. Land it (hs land ${lane.id}), or pass --discard to delete the branch anyway`;
}

/**
 * Remove a lane's working copy and forget it. An adopted worktree belongs to
 * whoever made it, so it is only released. The branch is kept unless asked;
 * deleting it is refused while it holds work no landing took (NS-453), unless
 * `discard` says the work is meant to be thrown away. `force` is a different
 * thing: remove the working copy even with uncommitted changes.
 */
export async function removeLane(root: string, id: string, opts: { deleteBranch?: boolean; force?: boolean; discard?: boolean; trunk?: string; /** The landing runner's tidy: the entry that names the lane is the one that just landed. */ tidying?: boolean } = {}): Promise<Lane> {
  const lanes = await readLanes(root);
  const lane = lanes.find((l) => l.id === id);
  if (!lane) throw new Error(`no lane ${id}`);
  // NS-470: a lane a queued or running landing names is not removed from under it (the working copy is what the landing reads).
  if (!opts.tidying) {
    const { readQueue } = await import("./landing-queue.ts");
    const live = readQueue(root).items.find((i) => ["queued", "held", "gating", "landing", "waiting-for-ci"].includes(i.state) && i.refs.some((r) => r.kind === "lane" && (r.name === lane.id || r.name === lane.item)));
    if (live) throw new Error(`lane ${lane.id} is in the landing queue (${live.id}, ${live.state}); let it land, or hold and resolve the entry first (hs landing queue), then remove the lane`);
  }
  const guard = opts.deleteBranch && !opts.discard && lane.kind !== "adopted";
  if (lane.kind === "clone" && existsSync(lane.path)) {
    if (!opts.force && tryGit(lane.path, "status", "--porcelain")?.trim()) throw new Error(`${lane.path} has uncommitted changes; use --force`);
    // A clone's commits live only in the clone until they are fetched: bring them home before deleting it.
    if (tryGit(lane.path, "rev-parse", "--verify", lane.branch)) git(root, "fetch", "--quiet", lane.path, `+${lane.branch}:${lane.branch}`);
  }
  if (guard) {
    const why = unlandedReason(root, lane, trunkTip(root, opts.trunk));
    if (why) throw new Error(why);
  }
  if (lane.kind === "worktree" && existsSync(lane.path)) git(root, "worktree", "remove", ...(opts.force ? ["--force"] : []), lane.path);
  if (lane.kind === "clone" && existsSync(lane.path)) rmSync(lane.path, { recursive: true, force: true });
  if (opts.deleteBranch && lane.kind !== "adopted") git(root, "branch", "-D", lane.branch);
  else if (lane.landed && tryGit(root, "rev-parse", "--verify", "--quiet", `refs/heads/${lane.branch}`)?.trim() === lane.landed.tip) await keepLandedTip(root, lane.branch, lane.landed.tip);
  await changeLanes(root, (now) => now.filter((l) => l.id !== lane.id));
  await releaseLeases(root, lane.id);
  return lane;
}

export function renderLanes(lanes: LaneView[]): string {
  if (!lanes.length) return "no lanes — hs lane add ID, or hs lane adopt PATH";
  const rows = lanes.map((l) => [
    l.id,
    l.claimed ? l.kind : "unclaimed",
    l.missing ? "missing" : `+${l.ahead ?? "?"} -${l.behind ?? "?"}${l.landed && l.ahead === 0 ? " landed" : ""}`,
    `${l.item ?? "-"}${l.itemState ? ` ${l.itemState}` : ""}`,
    l.done ? `done: ${l.done}` : "",
    l.branch === l.id ? "" : l.branch,
    l.path,
  ]);
  // Each column as wide as what is in it; one with nothing in it is not there.
  const wide = rows[0]!.map((_, c) => Math.max(...rows.map((r) => r[c]!.length)));
  return rows.map((r) => r.flatMap((x, c) => (wide[c] ? [x.padEnd(wide[c]!)] : [])).join("  ").trimEnd()).join("\n");
}
