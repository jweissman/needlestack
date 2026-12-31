// Register history, read from git: when each item appeared, changed state and
// closed. Git is the register's history, so nothing here is authority: the cache below only saves re-reading it.
//
// NS-330: a version is what changed since the one before (rows changed, ids gone, and how many are open), not the
// whole register again. Committed versions never change, so they are kept in a cache under git's directory and a
// command parses only commits it has not seen; before, every command re-read and re-parsed 200 copies of the register.

import { counted, gitDirOf, snap } from "./gitmemo.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { phase } from "./phase.ts";
import { closingText, normalize, parseRegister } from "./register-parse.ts";
import { expandSources, type Item } from "./register.ts";
import { haystackDir, isPure, localState } from "./state.ts";

/** What history keeps of a row: enough to tell a material edit from a prose-only commit (NS-428). */
export type Row = Pick<Item, "id" | "state" | "what" | "kind"> & Partial<Pick<Item, "pri" | "owner" | "capability" | "severity" | "impact" | "disposition">> & {
  /** The words a closed row gives for its closing (its state cell and disposition cell, undated); absent unless closed. */
  reason?: string;
};

/** Fields whose change is a material edit (state, disposition and reason have events of their own). */
const EDITED = ["what", "kind", "pri", "owner", "capability", "severity", "impact"] as const;

export interface Version {
  sha: string;
  at: string;
  subject: string;
  /** Rows new or different since the version before (every row, for the first). */
  changed: Row[];
  /** Ids in the version before and not in this one. */
  gone: string[];
  /** Work items not closed in this version. */
  open: number;
  /**
   * The window's first version, when older commits exist outside it (NS-428): its rows were already there, and what
   * happened to them before is unknown. They are baseline, not creations, and their dates are bounds.
   */
  boundary?: boolean;
  /** A partial clone does not hold it: what it changed is seen in the next version that is here (NS-743). */
  absent?: boolean;
}

export interface RegisterEvent {
  at: string;
  sha: string;
  subject: string;
  id: string;
  what: string;
  kind: string;
  /** The state before (null when created); for an edit, the state it stayed in. */
  from: string | null;
  to: string;
  /**
   * One model for what happens to an item (NS-428): created, state (a transition), disposition (the closing reason or
   * disposition of an item that stays closed) or edited (a material field changed; `fields` names them).
   */
  change: "created" | "state" | "disposition" | "edited";
  fields?: string[];
}

export interface ItemHistory {
  /** When the window first saw the item; a bound (it is at least this old) when `preexisting`. */
  firstSeen: string;
  /** The last event of any kind. */
  lastChanged: string;
  /** Closed inside the window: a closing the window observed. */
  closedAt?: string;
  /** Already there when the window began: its creation was not observed. */
  preexisting?: boolean;
}

export const sameRow = (a: Row, b: Row) => a.state === b.state && a.disposition === b.disposition && (a.reason ?? "") === (b.reason ?? "") && EDITED.every((f) => (a[f] ?? "") === (b[f] ?? ""));
export const openOf = (rows: Iterable<Row>) => [...rows].filter((r) => r.kind !== "initiative" && r.state !== "closed").length;

/**
 * Pure: versions oldest → newest in, events and per-item history out. Work is the changes, not the whole register.
 * Rows of a boundary version are baseline: no event, and their history says they pre-existed (NS-428).
 */
export function transitions(versions: Version[]): { events: RegisterEvent[]; items: Map<string, ItemHistory> } {
  const events: RegisterEvent[] = [];
  const items = new Map<string, ItemHistory>();
  const prior = new Map<string, Row>();
  for (const v of versions) {
    for (const id of v.gone) prior.delete(id);
    for (const i of v.changed) {
      const was = prior.get(i.id);
      prior.set(i.id, i);
      if (was && sameRow(was, i)) continue;
      const base = { at: v.at, sha: v.sha, subject: v.subject, id: i.id, what: i.what, kind: i.kind };
      const h = items.get(i.id) ?? { firstSeen: v.at, lastChanged: v.at };
      h.lastChanged = v.at;
      items.set(i.id, h);
      if (!was && v.boundary) {
        h.preexisting = true;
        continue;
      }
      if (!was) {
        events.push({ ...base, from: null, to: i.state, change: "created" });
        if (i.state === "closed") h.closedAt = v.at;
        continue;
      }
      if (was.state !== i.state) {
        events.push({ ...base, from: was.state, to: i.state, change: "state" });
        if (i.state === "closed") h.closedAt = v.at;
        else delete h.closedAt;
      } else if (i.state === "closed" && (was.disposition !== i.disposition || (was.reason ?? "") !== (i.reason ?? ""))) {
        events.push({ ...base, from: was.state, to: i.state, change: "disposition", fields: [was.disposition !== i.disposition ? "disposition" : "reason"] });
      }
      const fields = EDITED.filter((f) => (was[f] ?? "") !== (i[f] ?? ""));
      if (fields.length) events.push({ ...base, from: i.state, to: i.state, change: "edited", fields });
    }
  }
  return { events, items };
}

/** Whether this clone leaves out content (`--filter=blob:none`): a version it does not hold is then not known, where in a whole clone the file was not there. */
export function isPartial(root: string): boolean {
  const r = Bun.spawnSync(["git", "config", "--get-regexp", "^(extensions\\.partialclone|remote\\..*\\.promisor)$"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  return r.stdout.toString().trim() !== "";
}

/** How long hs waits for a remote before it says so. */
export const REMOTE_MS = 120_000;

/**
 * Asks the remote, once, for every version of these files up to `to` that a partial clone does not hold. git would fetch them one at a time as each is
 * read, and wait for ever where the remote does not answer (NS-743), so reads never fetch, and this is only done when it is asked for by name.
 */
export async function fetchVersions(root: string, files: string[], to: string, wait = REMOTE_MS): Promise<{ ok: boolean; fetched: number; why?: string }> {
  const log = await git(root, ["log", "--raw", "--no-abbrev", "--no-renames", "-m", "--first-parent", "--format=", to, "--", ...files]);
  const all = [...new Set(log.out.split("\n").flatMap((l) => /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AM]/.exec(l)?.[1] ?? []))];
  const has = Bun.spawnSync(["git", "cat-file", "--batch-check"], { cwd: root, stdin: Buffer.from(all.join("\n") + "\n"), stdout: "pipe", stderr: "ignore", env: { ...process.env, GIT_NO_LAZY_FETCH: "1" } });
  const missing = has.stdout.toString().split("\n").flatMap((l) => /^([0-9a-f]+) missing$/.exec(l)?.[1] ?? []);
  if (!missing.length) return { ok: true, fetched: 0 };
  const remote = (await git(root, ["config", "--get", "extensions.partialclone"])).out.trim() || "origin";
  const r = Bun.spawnSync(["git", "-c", "fetch.negotiationAlgorithm=noop", "fetch", "-q", remote, "--no-tags", "--no-write-fetch-head", "--recurse-submodules=no", "--filter=blob:none", "--stdin"], { cwd: root, stdin: Buffer.from(missing.join("\n") + "\n"), stdout: "ignore", stderr: "pipe", timeout: wait, killSignal: "SIGKILL", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (r.exitCode === 0) return { ok: true, fetched: missing.length };
  return { ok: false, fetched: 0, why: r.exitedDueToTimeout ? `${remote} did not answer in ${Math.round(wait / 1000)} s` : r.stderr.toString().trim().split("\n").at(-1) || `git fetch exited ${r.exitCode}` };
}

/**
 * Each `sha:path` blob in one `git cat-file --batch` (a missing one is undefined): one process for the whole history,
 * not one per commit and source. A long register history read with one spawn each took minutes (NS-267).
 * `here`: only those this clone holds. In a partial clone git would otherwise fetch each missing one from the network, one at a time.
 */
export async function blobs(root: string, refs: string[]): Promise<(string | undefined)[]> {
  if (!refs.length) return [];
  const proc = Bun.spawn(["git", "cat-file", "--batch"], { cwd: root, stdin: new Blob([refs.map((x) => `${x}\n`).join("")]), stdout: "pipe", stderr: "ignore", env: { ...process.env, GIT_NO_LAZY_FETCH: "1" } });
  const out = Buffer.from(await new Response(proc.stdout).arrayBuffer());
  if ((await proc.exited) !== 0) return refs.map(() => undefined);
  const found: (string | undefined)[] = [];
  let at = 0;
  for (let k = 0; k < refs.length; k++) {
    const eol = out.indexOf(10, at);
    if (eol < 0) break;
    const header = out.subarray(at, eol).toString();
    at = eol + 1;
    const size = / blob (\d+)$/.exec(header);
    if (!size) {
      found.push(undefined);
      continue;
    }
    found.push(out.subarray(at, at + Number(size[1])).toString());
    at += Number(size[1]) + 1;
  }
  return found;
}

/** Committed versions of the register (oldest first), then the working tree if it differs. */
export function registerVersions(root: string, config: RegisterConfig = {}, limit = 200): Promise<Version[]> {
  return snap(root, `history\0${JSON.stringify(config)}\0${limit}`, () => readVersionsOnce(root, config, limit));
}

function readVersionsOnce(root: string, config: RegisterConfig, limit: number): Promise<Version[]> {
  counted("register history");
  return phase(`reading the register's history in git (last ${limit} commits)`, () => readVersions(root, config, limit));
}

interface Commit {
  sha: string;
  at: string;
  subject: string;
  touched: string[];
}

/** A committed version as the cache keeps it: the full sha, and its changes since the one before it in `chain`. */
type Link = Omit<Version, "sha"> & { sha: string };

interface Cache {
  key: string;
  /** HEAD when `window` was read, and the window: the last `limit` commits that touched a source, oldest first. */
  head: string;
  limit: number;
  window: Commit[];
  /** Committed versions, oldest first; the first holds every row. Always contains the window's commits, in order. */
  chain: Link[];
}

const CACHE = "history.json";
const MAX_CHAIN = 2000;

/**
 * What the cached rows depend on: the sources and register settings, and the code that turns text into rows. The
 * code's own text is in the key (it survives bundling), so a new hs never reuses rows an older one parsed.
 */
const keyOf = (sources: string[], config: RegisterConfig) =>
  String(Bun.hash(JSON.stringify([2, sources, config, parseRegister.toString(), normalize.toString()])));

function readCache(root: string, key: string): Cache | undefined {
  if (!haystackDir(root)) return undefined;
  try {
    const c = JSON.parse(readFileSync(localState(root, CACHE), "utf8")) as Cache;
    return c.key === key ? c : undefined;
  } catch {
    return undefined;
  }
}

function writeCache(root: string, c: Cache): void {
  if (!haystackDir(root)) return; // a pure run, or outside git: nothing is kept
  const path = localState(root, CACHE);
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, JSON.stringify(c));
    renameSync(`${path}.tmp`, path);
  } catch {
    // A cache that cannot be written is only slower next time.
  }
}

/** HEAD's full sha, read from git's files (no process); undefined when it cannot be read that way. */
function headOf(root: string): string | undefined {
  const dir = isPure() ? undefined : gitDirOf(root);
  if (!dir) return undefined;
  try {
    const head = readFileSync(`${dir}/HEAD`, "utf8").trim();
    const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
    if (!ref) return /^[0-9a-f]{40}$/.test(head) ? head : undefined;
    // A linked worktree keeps its refs in the common directory.
    const common = existsSync(`${dir}/commondir`) ? `${dir}/${readFileSync(`${dir}/commondir`, "utf8").trim()}` : dir;
    for (const d of [dir, common]) if (existsSync(`${d}/${ref}`)) return readFileSync(`${d}/${ref}`, "utf8").trim();
    for (const line of readFileSync(`${common}/packed-refs`, "utf8").split("\n")) if (line.endsWith(` ${ref}`)) return line.split(" ")[0];
  } catch {}
  return undefined;
}

/** Commits from `git log --format=%x1e%H%x09%cI%x09%s --name-only`, newest first as git prints them; returned oldest first. */
function commitsOf(log: string, sources: string[]): Commit[] {
  return log
    .split("\x1e")
    .filter((c) => c.trim())
    .map((c) => {
      const [head, ...files] = c.split("\n").filter(Boolean);
      const [sha, at, subject] = head!.split("\t") as [string, string, string];
      return { sha, at, subject, touched: sources.filter((s) => files.includes(s)) };
    })
    .reverse();
}

export async function git(root: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  const proc = Bun.spawn(["git", ...args], { cwd: root, stdout: "pipe", stderr: "ignore", stdin: "ignore" });
  const out = await new Response(proc.stdout).text();
  return { ok: (await proc.exited) === 0, out };
}

async function windowOf(root: string, sources: string[], limit: number): Promise<Commit[] | undefined> {
  // Which sources each commit touched, so only those are read again.
  const log = await git(root, ["log", `-n${limit}`, "--format=%x1e%H%x09%cI%x09%s", "--name-only", "--", ...sources]);
  return log.ok ? commitsOf(log.out, sources) : undefined;
}

/**
 * NS-594: the window after HEAD moved, from the one cached, asking git only for the commits since (a path-limited log of
 * the whole window costs 60 to 140 ms on a 200-commit window; the new commits cost a few). Exact only when the cached
 * HEAD is an ancestor of the new one and nothing between them is a merge, so the log's order is the chain's order;
 * anything else (a rebase, a reset, a merge) is undefined and the caller reads the whole window again.
 */
async function extendWindow(root: string, sources: string[], limit: number, cache: Cache, head: string): Promise<Commit[] | undefined> {
  const range = `${cache.head}..${head}`;
  const [ancestor, merges, log] = await Promise.all([
    git(root, ["merge-base", "--is-ancestor", cache.head, head]),
    git(root, ["rev-list", "--merges", "-n1", range]),
    git(root, ["log", "--format=%x1e%H%x09%cI%x09%s", "--name-only", range, "--", ...sources]),
  ]);
  if (!ancestor.ok || !merges.ok || merges.out.trim() || !log.ok) return undefined;
  return [...cache.window, ...commitsOf(log.out, sources)].slice(-limit);
}

/** The state after replaying links: every row by id. */
export function replay(links: Link[]): Map<string, Row> {
  const rows = new Map<string, Row>();
  for (const l of links) {
    for (const id of l.gone) rows.delete(id);
    for (const r of l.changed) rows.set(r.id, r);
  }
  return rows;
}

/** The row history keeps of an item: only the fields that are set, so a cached row stays small. */
export function rowOf(i: Item, cells?: Record<string, string>): Row {
  const r: Row = { id: i.id, state: i.state, what: i.what, kind: i.kind };
  for (const f of ["pri", "owner", "capability", "severity", "impact", "disposition"] as const) if (i[f]) r[f] = i[f];
  const reason = cells ? closingText(cells, i.state) : "";
  if (reason) r.reason = reason;
  return r;
}

/** Commits whose blobs are read at once: bounds what a long cold read holds in memory (NS-594). */
const CHUNK = 20;

/**
 * NS-644: a register's rows by id. A row's item depends on its own cells only (the register-wide checks only add faults,
 * which history does not keep), so each distinct row is normalized once and a version costs a lookup per row. A later
 * row with an id replaces an earlier one, as in normalize.
 */
function rowsOf(parsed: ReturnType<typeof parseRegister>, config: RegisterConfig, memo: Map<string, Row | undefined>): Map<string, Row> {
  const now = new Map<string, Row>();
  for (const r of parsed) {
    // Its shape and tags too: a checklist line and a table row of the same cells are of different kinds (NS-1105).
    const key = JSON.stringify([r.shape, r.cells, r.tagged]);
    if (!memo.has(key)) {
      const item = normalize([r], config).items[0];
      memo.set(key, item && rowOf(item, r.cells));
    }
    const row = memo.get(key);
    if (row) now.set(row.id, row);
  }
  return now;
}

/** Parses commits from git, each as its changes since the one before; `before` is the state before the first. */
async function parseCommits(root: string, sources: string[], config: RegisterConfig, commits: Commit[], before?: { sha: string; rows: Map<string, Row> }): Promise<Link[]> {
  if (!commits.length) return [];
  // Every source at the first commit (or at the commit before, when continuing); later only what each touched.
  const bySource = new Map<string, ReturnType<typeof parseRegister>>();
  const start = await blobs(root, sources.map((s) => `${before ? before.sha : commits[0]!.sha}:${s}`));
  sources.forEach((s, k) => bySource.set(s, parseRegister(start[k] ?? "", s)));
  let prior = before?.rows ?? new Map<string, Row>();
  const partial = isPartial(root);
  // Until every source was read once, nothing is known of the rows; the first version that is whole is then a baseline, not a beginning.
  const unread = new Set(partial ? sources.filter((_, k) => start[k] === undefined) : []);
  let baseline = !before && unread.size > 0;
  const memo = new Map<string, Row | undefined>();
  const links: Link[] = [];
  for (let from = 0; from < commits.length; from += CHUNK) {
    const chunk = commits.slice(from, from + CHUNK);
    // The first commit of a fresh read is the state the sources were just read at.
    const refs = chunk.flatMap((c, k) => (from + k === 0 && !before ? [] : c.touched).map((s) => `${c.sha}:${s}`));
    const texts = await blobs(root, refs);
    let next = 0;
    for (const [k, c] of chunk.entries()) {
      let absent = from + k === 0 && unread.size > 0;
      if (from + k > 0 || before) for (const s of c.touched) {
        const text = texts[next++];
        if (text === undefined && partial) absent = true;
        else bySource.set(s, parseRegister(text ?? "", s)), unread.delete(s);
      }
      if (absent || unread.size) {
        links.push({ sha: c.sha, at: c.at, subject: c.subject, changed: [], gone: [], open: openOf(prior.values()), absent: true });
        continue;
      }
      const parsed = sources.flatMap((s) => bySource.get(s) ?? []);
      const now = rowsOf(parsed, config, memo);
      const changed = [...now.values()].filter((r) => !prior.has(r.id) || !sameRow(prior.get(r.id)!, r));
      links.push({ sha: c.sha, at: c.at, subject: c.subject, changed, gone: [...prior.keys()].filter((id) => !now.has(id)), open: openOf(now.values()), ...(baseline ? { boundary: true } : {}) });
      baseline = false;
      prior = now;
    }
    // Let a phase timer speak on a long history.
    await Bun.sleep(0);
  }
  return links;
}

/** The most commits a first read of the whole history takes: older ones are left out, and the oldest read is then a baseline. */
const WHOLE = 2000;

/**
 * The register at `to` and at the commits before it that changed it, oldest first: all of them, or those after `from`, whose own rows then come first
 * as the baseline (NS-688). Where `readVersions` keeps a window for the views that open on every command, this is read once and added to. The first
 * parent is followed, so a register that changed on two branches is not seen going back and forth.
 */
export async function versionsTo(root: string, config: RegisterConfig, to: string, from?: string, most = WHOLE): Promise<Version[]> {
  const sources = expandSources(root, config.sources);
  if (!sources.length) return [];
  const log = await git(root, ["log", ...(from ? [] : [`-n${most}`]), "--first-parent", "-m", "--format=%x1e%H%x09%cI%x09%s", "--name-only", from ? `${from}..${to}` : to, "--", ...sources]);
  const commits = log.ok ? commitsOf(log.out, sources) : [];
  if (!commits.length) return [];
  if (!from) return (await parseCommits(root, sources, config, commits)).map((l, k) => (k === 0 && commits.length === most ? { ...l, boundary: true } : l));
  const texts = await blobs(root, sources.map((s) => `${from}:${s}`));
  const rows = rowsOf(sources.flatMap((s, k) => parseRegister(texts[k] ?? "", s)), config, new Map());
  const base: Version = { sha: from, at: commits[0]!.at, subject: "", changed: [...rows.values()], gone: [], open: openOf(rows.values()), boundary: true };
  return [base, ...(await parseCommits(root, sources, config, commits, { sha: from, rows }))];
}

/** What rows read from git depend on besides the text: a change of it means reading them again. */
export const registerKey = (root: string, config: RegisterConfig): string => keyOf(expandSources(root, config.sources), config);

async function readVersions(root: string, config: RegisterConfig, limit: number): Promise<Version[]> {
  // A glob source reads the files it names today; history before a file existed is not asked for.
  const sources = expandSources(root, config.sources);
  if (!sources.length) return [];
  const key = keyOf(sources, config);
  const cache = readCache(root, key);
  const head = headOf(root);
  // HEAD has not moved: the window is the one read last time, and git is not asked.
  const reusable = cache && head && cache.limit === limit;
  const window = reusable ? (cache.head === head ? cache.window : (await extendWindow(root, sources, limit, cache, head)) ?? (await windowOf(root, sources, limit))) : await windowOf(root, sources, limit);
  if (!window) return [];

  // The cached chain holds the window when it holds its first commit and continues in step; anything else is a
  // rewritten history, and the window is read again from git.
  let chain = cache?.chain ?? [];
  const at = window.length ? chain.findIndex((l) => l.sha === window[0]!.sha) : -1;
  const kept = at < 0 ? 0 : window.findIndex((c, k) => chain[at + k]?.sha !== c.sha);
  const known = at < 0 ? 0 : kept < 0 ? window.length : kept;
  if (at < 0) chain = [];
  else chain = chain.slice(0, at + known);
  const fresh = await parseCommits(root, sources, config, window.slice(known), known ? { sha: chain.at(-1)!.sha, rows: replay(chain) } : undefined);
  chain = [...chain, ...fresh];

  // The window's first version holds every row; the rest are its changes.
  const start = at < 0 ? 0 : at;
  const first = replay(chain.slice(0, start + 1));
  const links = chain.slice(start);
  const versions: Version[] = links.map((l, k) => ({ ...(k === 0 ? { ...l, changed: [...first.values()], gone: [] } : l), sha: l.sha.slice(0, 7) }));
  // A window that filled to its limit left older commits out: its first version is a baseline, not a beginning (NS-428).
  if (versions[0] && window.length >= limit) versions[0].boundary = true;

  if (head && (fresh.length || cache?.head !== head || !cache)) {
    // Keep at most MAX_CHAIN links: the oldest kept becomes a full version.
    const trimmed = chain.length > MAX_CHAIN ? [{ ...chain[chain.length - MAX_CHAIN]!, changed: [...replay(chain.slice(0, chain.length - MAX_CHAIN + 1)).values()], gone: [] }, ...chain.slice(chain.length - MAX_CHAIN + 1)] : chain;
    writeCache(root, { key, head, limit, window, chain: trimmed });
  }

  // The working tree, when it differs from the last commit.
  const parsed = (await Promise.all(sources.map(async (s) => parseRegister(await Bun.file(`${root}/${s}`).text().catch(() => ""), s)))).flat();
  const working = normalize(parsed, config).items;
  const last = replay(chain);
  const workingCells = new Map(parsed.map((r) => [`${r.source}:${r.line}`, r.cells] as const));
  const rows = working.map((i) => rowOf(i, workingCells.get(`${i.source}:${i.line}`)));
  const now = new Set(rows.map((r) => r.id));
  const gone = [...last.keys()].filter((id) => !now.has(id));
  // The same ids in the same states is the same register (rows replayed from changes come back in another order).
  const order = (xs: Iterable<Row>) => [...xs].map((r) => `${r.id}:${r.state}`).sort().join("\n");
  const material = (xs: Iterable<Row>) => [...xs].map((r) => JSON.stringify(r)).sort().join("\n");
  if (!versions.length || order(last.values()) !== order(rows) || material(last.values()) !== material(rows)) {
    const whatChanged = rows.filter((r) => !last.has(r.id) || !sameRow(last.get(r.id)!, r));
    versions.push({ sha: "working", at: new Date().toISOString(), subject: "uncommitted changes", changed: versions.length ? whatChanged : rows, gone: versions.length ? gone : [], open: openOf(rows) });
  }
  return versions;
}
