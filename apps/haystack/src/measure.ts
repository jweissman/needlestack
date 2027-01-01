// Measurement memory: a content-addressed cache for pins, ratchets and measures,
// and a history of every reading. Both live in <git-dir>/haystack beside the
// receipt ledger: per clone, never committed.
//
// A check that declares `inputs` (globs) is cached by the hash of its command
// and the contents of those files: unchanged inputs, unchanged answer. A check
// without inputs always runs — Haystack will not guess what it depends on.

import { counted, forget, INPUTS, snap } from "./gitmemo.ts";
import { commonDirOf, recordsIn } from "./gitmemo.ts";
import { type BigIntStats, appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { stat } from "node:fs/promises";
export { sparkline } from "./style.ts";
import { haystackDir } from "./ledger.ts";
import { commandText, type CacheRule, type Command } from "../../../packages/protocol/src/index.ts";
import { folderTime, whileSame } from "./stays.ts";

export type CheckKind = "pin" | "ratchet" | "measure";

export interface Reading {
  /** `test`: a test that hs check saw fail, by its own name (NS-1036). Only failures are kept so, and they say nothing of how it stands now. */
  kind: CheckKind | "test";
  name: string;
  at: string;
  revision: string;
  value?: number;
  holds?: boolean;
  inputs?: string;
  cached: boolean;
  /** When what it read was made, as its source says (NS-795): not when hs read it. */
  observed?: string;
}

function dir(root: string): string | undefined {
  return haystackDir(root);
}

/**
 * The per-file memo's version. A file's identity there is "size NUL mtime NUL inode" with the mtime in whole integer
 * nanoseconds (stat's bigint mtimeNs), the text the Rust hsr (crates/hsr/src/accepted.rs) prints too; never a float.
 */
const FILE_MEMO_VERSION = 2;

/** sha256 over the command and every matched input file's path and content hash. */
export const inputsKey = (root: string, command: string, inputs: string[]): Promise<string> =>
  // Once for a report (a read opens the snapshot): it asked three times, each a look at every file. What runs a command forgets it (ranSomething).
  snap(root, `${INPUTS}${command}\0${inputs.join("\0")}`, () => inputsKeyNow(root, command, inputs));

async function inputsKeyNow(root: string, command: string, inputs: string[]): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(command);
  const setKey = new Bun.CryptoHasher("sha256").update(`${command}\0${inputs.join("\0")}`).digest("hex").slice(0, 24);
  const { files: sorted, listHash } = await inputFiles(root, inputs, setKey);
  const files = { size: sorted.length };
  // NS-530: reading every input is the cost (Kyrie: 282 MB in 7,297 files, ~0.8 s on each read). As git's index does,
  // a file whose size, mtime and inode are as they were when last hashed is not read again. Two memos, in the clone's
  // haystack dir: per set of inputs, the stat fingerprint of the whole set and the key it gave; per file, its stat and
  // content hash, read only when the set changed, so one edited file costs one file's read. NS-550: the stat numbers go
  // into one typed array hashed once (not a string per file), with the list's own hash: ~25 ms for 7,297 files.
  const nums = new BigInt64Array(sorted.length * 3);
  // Concurrently: on Kyrie's 7,297 files ~6 ms, against ~13 ms one at a time.
  await Promise.all(
    sorted.map((path, i) =>
      stat(join(root, path), { bigint: true }).then(
        (st) => {
          nums[i * 3] = st.size;
          nums[i * 3 + 1] = st.mtimeNs;
          nums[i * 3 + 2] = st.ino;
        },
        () => {
          nums[i * 3] = -1n;
        },
      ),
    ),
  );
  const fingerprint = new Bun.CryptoHasher("sha256").update(listHash).update(new Uint8Array(nums.buffer)).digest("hex").slice(0, 32);
  const sets = readSets<{ stat: string; key: string }>(root, "inputs-sets.json");
  const hit = sets[setKey];
  if (hit?.stat === fingerprint) return hit.key;
  // NS-606: the file memo is versioned ({version, files}); one of another version is no memo, so every file is read again.
  const memo = readMemo<{ version?: number; files?: Record<string, [string, string]> }>(root, "inputs-files.json");
  const known = memo.version === FILE_MEMO_VERSION && memo.files ? memo.files : {};
  const stats = sorted.map((_, i) => (nums[i * 3] === -1n ? "gone" : `${nums[i * 3]}\0${nums[i * 3 + 1]}\0${nums[i * 3 + 2]}`));
  // A fresh worktree knows none of its files: what git names as unchanged is looked up by its blob (NS-1058). Two git processes cost more than reading a few files.
  const unread = sorted.filter((path, i) => nums[i * 3] !== -1n && known[path]?.[0] !== stats[i]).length;
  const content = unread > 100 ? (await import("./known-content.ts")).knownContent(root) : undefined;
  for (const [i, path] of sorted.entries()) {
    const was = known[path];
    let sum = (was && was[0] === stats[i] ? was[1] : undefined) ?? content?.of(path, Number(nums[i * 3]));
    if (!sum) {
      const bytes = await Bun.file(join(root, path)).bytes();
      sum = hashOf(bytes);
      content?.learn(path, bytes, sum);
    }
    if (was?.[0] !== stats[i]) {
      known[path] = [stats[i]!, sum];
    }
    hasher.update(`\0${path}\0${sum}`);
  }
  const key = `${files.size}:${hasher.digest("hex").slice(0, 24)}`;
  content?.keep();
  writeMemo(root, "inputs-files.json", () => ({ version: FILE_MEMO_VERSION, files: known }));
  writeSets<{ stat: string; key: string }>(root, "inputs-sets.json", (m) => ({ ...m, [setKey]: { stat: fingerprint, key } }));
  return key;
}

/**
 * NS-667: the content hash of files as they are, from the same per-file memo: a file whose size, mtime and inode are as
 * they were is not read. As git does, one written in the last two seconds is hashed and not kept: an edit within the
 * clock's grain would look the same. `keep` writes what was learned.
 */
/** What stands for a file's content wherever hs compares two states of it. */
export const hashOf = (content: string | Uint8Array): string => new Bun.CryptoHasher("sha256").update(content).digest("hex").slice(0, 32);

export function fileHashes(root: string): { of(path: string, st: BigIntStats): string; keep(): void } {
  const memo = readMemo<{ version?: number; files?: Record<string, [string, string]> }>(root, "inputs-files.json");
  const known = memo.version === FILE_MEMO_VERSION && memo.files ? memo.files : {};
  let learned = false;
  return {
    of(path, st) {
      const stamp = `${st.size}\0${st.mtimeNs}\0${st.ino}`;
      const was = Object.hasOwn(known, path) ? known[path] : undefined;
      if (was?.[0] === stamp) return was[1];
      const sum = hashOf(readFileSync(isAbsolute(path) ? path : join(root, path)));
      if (Date.now() - Number(st.mtimeMs) > 2000) (known[path] = [stamp, sum]), (learned = true);
      return sum;
    },
    keep: () => void (learned && writeMemo(root, "inputs-files.json", () => ({ version: FILE_MEMO_VERSION, files: known }))),
  };
}

/**
 * The files a set of input globs matches (NS-550). Globbing a large tree costs more than statting it (Kyrie: ~25 ms to
 * glob 7,297 files under 620 directories, ~3 ms to stat the directories), so the sorted list is kept with the mtime of
 * every directory it was read from: each pattern's static base, and every directory below it when the pattern reaches
 * deeper. A file added, removed or renamed changes its directory's mtime, and the list is globbed again.
 */
async function inputFiles(root: string, inputs: string[], setKey: string): Promise<{ files: string[]; listHash: string }> {
  type Listed = { dirs: [string, string][]; files: string[]; hash: string };
  const memo = readSets<Listed>(root, "inputs-lists.json");
  const was = memo[setKey];
  const mtime = (d: string) => {
    const path = d === "." ? root : `${root}/${d}`;
    try {
      return (folderTime(path) ?? statSync(path, { bigint: true }).mtimeNs).toString();
    } catch {
      return "-1";
    }
  };
  if (was && was.dirs.every(([d, m]) => mtime(d) === m)) return { files: was.files, listHash: was.hash };
  const files = new Set<string>();
  const dirs = new Set<string>();
  // A linked worktree's .git is a file that names the worktree: counting it, no two checkouts of one commit ever shared a pass (NS-701).
  // What is under node_modules is no input unless the pattern names that directory: a tool may keep its results there (NS-1056).
  const keptBy = (pattern: string) => {
    const named = pattern.split("/").includes("node_modules");
    return (path: string) => path !== ".git" && !path.startsWith(".git/") && (named || (!path.includes("node_modules/") && !path.startsWith("node_modules")));
  };
  // A pattern led by "!" takes its matches out again (NS-441), whatever order they are listed in.
  const skip = inputs.filter((p) => p.startsWith("!")).map((p) => new Bun.Glob(p.slice(1)));
  for (const pattern of inputs.filter((p) => !p.startsWith("!"))) {
    const kept = keptBy(pattern);
    for await (const path of new Bun.Glob(pattern).scan({ cwd: root, dot: true }))
      if (kept(path) && !skip.some((g) => g.match(path))) files.add(path);
    const segments = pattern.split("/");
    const wild = segments.findIndex((seg) => /[*?[{]/.test(seg));
    const base = (wild < 0 ? segments.slice(0, -1) : segments.slice(0, wild)).join("/") || ".";
    dirs.add(base);
    if (wild >= 0 && (wild < segments.length - 1 || pattern.includes("**")))
      for await (const d of new Bun.Glob(base === "." ? "**" : `${base}/**`).scan({ cwd: root, dot: true, onlyFiles: false }))
        if (kept(d) && mtime(d) !== "-1" && statSync(join(root, d)).isDirectory()) dirs.add(d);
  }
  const sorted = [...files].sort();
  const hash = new Bun.CryptoHasher("sha256").update(sorted.join("\0")).digest("hex").slice(0, 32);
  writeSets<Listed>(root, "inputs-lists.json", (m) => ({ ...m, [setKey]: { dirs: [...dirs].sort().map((d) => [d, mtime(d)] as [string, string]), files: sorted, hash } }));
  return { files: sorted, listHash: hash };
}

/** NS-606: the per-set memos are {version, sets}; one of another version reads as empty, so it is rebuilt. */
function readSets<T>(root: string, name: string): Record<string, T> {
  const memo = readMemo<{ version?: number; sets?: Record<string, T> }>(root, name);
  return memo.version === FILE_MEMO_VERSION && memo.sets ? memo.sets : {};
}
function writeSets<T>(root: string, name: string, change: (current: Record<string, T>) => Record<string, T>) {
  writeMemo<{ version?: number; sets?: Record<string, T> }>(root, name, (raw) => ({ version: FILE_MEMO_VERSION, sets: change(raw.version === FILE_MEMO_VERSION && raw.sets ? raw.sets : {}) }));
}

function readMemo<T extends object>(root: string, name: string): T {
  const d = dir(root);
  if (!d || !existsSync(join(d, name))) return {} as T;
  try {
    return whileSame(join(d, name), [join(d, name)], () => JSON.parse(readFileSync(join(d, name), "utf8")) as T);
  } catch {
    return {} as T;
  }
}
/** Re-read, change, rename a temp file over it (NS-495's pattern): a reader never sees half a file. A memo that cannot be written only costs the next read a hash. */
function writeMemo<T extends object>(root: string, name: string, change: (current: T) => T) {
  const d = dir(root);
  if (!d) return;
  try {
    mkdirSync(d, { recursive: true });
    const tmp = join(d, `${name}.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify(change(readMemo<T>(root, name))));
    renameSync(tmp, join(d, name));
  } catch {
    // ignored: see above
  }
}

type CacheFile = Record<string, { at: string; revision: string; result: unknown; output?: string; tests?: number }>;

function loadCache(root: string): CacheFile {
  const d = dir(root);
  // Kept only for who reads it: a write changes what it is given.
  return d ? loadCacheAt(d, (file) => whileSame(file, [file], () => readCache(file))) : {};
}

const readCache = (file: string) => JSON.parse(readFileSync(file, "utf8")) as CacheFile;

function loadCacheAt(d: string, read = readCache): CacheFile {
  if (!existsSync(join(d, "cache.json"))) return {};
  try {
    return read(join(d, "cache.json"));
  } catch {
    return {};
  }
}

/**
 * NS-495: the cache file is shared by every lane, so a write re-reads the current file, applies this one change and replaces
 * the file by renaming a temp file from the same directory (a reader sees the old file or the new one, never half of one).
 * Two writers can still race between the read and the rename; the loser's entry is then recomputed, never corrupted.
 */
function updateCache(d: string, change: (cache: CacheFile) => void) {
  mkdirSync(d, { recursive: true });
  const cache = loadCacheAt(d);
  change(cache);
  const tmp = join(d, `cache.json.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify(cache));
    renameSync(tmp, join(d, "cache.json"));
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

export interface CacheOptions {
  root: string;
  revision: string;
  fresh?: boolean;
  /** Reuse only: on a miss, `compute` answers but nothing is kept (a read that must not run anything, NS-343). */
  peek?: boolean;
}

/** What a check says its result depends on: its files, and the rest of its cache rule (NS-298). */
export type Rule = CacheRule & { inputs?: string[] };

const UNIT: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** "10m" as milliseconds; undefined for words that are not a length of time (lint names them, and nothing is reused by them). */
export const ttlMs = (ttl: string): number | undefined => {
  const m = /^(\d+)([smhd])$/.exec(ttl.trim());
  return m && Number(m[1]) > 0 ? Number(m[1]) * UNIT[m[2]!]! : undefined;
};

/** The command with the environment it declares it reads. The text is hashed, so a value is never written down. */
const keyText = (command: Command, rule: CacheRule) =>
  rule.cache_env?.length ? `${commandText(command)}\0env ${JSON.stringify([...rule.cache_env].sort().map((k) => [k, process.env[k] ?? null]))}` : commandText(command);

/** Globs that match no file (a folder renamed, a pattern mistyped) say nothing of what a result depends on, so none is kept under them (NS-926). */
const sawNothing = (key: string) => key.startsWith("0:");

/** The key of a check's kept result; undefined when it declares nothing its result depends on. */
export async function ruleKey(root: string, id: string, command: Command, rule: Rule): Promise<string | undefined> {
  if (!rule.inputs?.length && !rule.cache_ttl) return undefined;
  const text = keyText(command, rule);
  if (!rule.inputs?.length) return `${id}@${new Bun.CryptoHasher("sha256").update(text).digest("hex")}`;
  const key = await inputsKey(root, text, rule.inputs);
  return sawNothing(key) ? undefined : `${id}@${key}`;
}

/** Whether a result of that time may still be used under its rule. */
export const youngEnough = (at: string, rule: CacheRule) => rule.cache_ttl === undefined || Date.now() - Date.parse(at) < (ttlMs(rule.cache_ttl) ?? 0);

/** Why a kept result was allowed to stand in for a run: every reuse says it. */
export function whyReused(at: string, rule: Rule): string {
  const env = (rule.cache_env ?? []).map((k) => `$${k}`).join(", ");
  const same = [rule.inputs?.length ? "its declared inputs" : "", env].filter(Boolean).join(" and ");
  return [same ? `${same} ${rule.inputs?.length || rule.cache_env!.length > 1 ? "are" : "is"} unchanged` : "", rule.cache_ttl ? `it ran at ${at.slice(0, 19)}Z and is kept for ${rule.cache_ttl}` : ""].filter(Boolean).join("; ");
}

/** The cached result for this command under its rule, if one is kept; never computes one (a read's observation, NS-605). */
export async function recordedResult<T>(opts: CacheOptions, id: string, command: Command, rule: Rule): Promise<T | undefined> {
  const key = await ruleKey(opts.root, id, command, rule);
  const entry = key ? loadCache(opts.root)[key] : undefined;
  return entry && youngEnough(entry.at, rule) ? (entry.result as T) : undefined;
}

/** A check that could not run (a timeout, a provider that exited) has no result to keep: the next run tries again. */
const neverRan = (result: unknown) => {
  const r = (result ?? {}) as { error?: unknown; failed?: unknown };
  return !!(r.error || r.failed);
};

/** Runs `compute` unless a result for the same command is kept and its rule lets it be reused; `why` says what let it. */
export async function cached<T>(
  opts: CacheOptions,
  id: string,
  command: Command,
  rule: Rule,
  compute: () => Promise<T>,
): Promise<{ result: T; cached: boolean; key?: string; why?: string }> {
  const key = await ruleKey(opts.root, id, command, rule);
  if (!key) return { result: await compute(), cached: false };
  const kept = loadCache(opts.root)[key];
  if (!opts.fresh && kept && !neverRan(kept.result) && youngEnough(kept.at, rule)) return { result: kept.result as T, cached: true, key, why: whyReused(kept.at, rule) };
  const result = await compute();
  if (opts.peek || neverRan(result)) return { result, cached: false, key };
  const d = dir(opts.root);
  if (d) {
    const entry = { at: new Date().toISOString(), revision: opts.revision, result };
    // Keep only the newest entry per check.
    updateCache(d, (c) => {
      for (const k of Object.keys(c)) if (k.startsWith(`${id}@`)) delete c[k];
      c[key] = entry;
    });
  }
  return { result, cached: false, key };
}

/**
 * NS-441: a support task's passing result, kept by the digest of what it reads. Only a pass is ever kept; a failed, unknown
 * or refused result is not. The store is the cache file of the git common directory, so a lane, the integration copy a
 * landing is gated in and the main checkout share it (content-addressed, so sharing cannot make a result stale).
 */
export function sharedDir(root: string): string | undefined {
  if (!dir(root)) return undefined; // --pure: no local state
  const d = commonDirOf(root);
  return d ? recordsIn(d, root) : undefined;
}

export interface PassRecord {
  digest: string;
  at: string;
  revision: string;
  /** The end of the passing run's output (NS-450), so a ratchet that reads the task can be answered from the cache. */
  output?: string;
  /** How many tests passed in it, where its runner says so (NS-1144). */
  tests?: number;
}

/** The digest of a support task's command (and hs version) and the files its globs match, and the pass kept for it. */
export async function passFor(root: string, name: string, command: Command, globs: string[], version: string, rule: CacheRule = {}): Promise<{ digest: string; hit?: PassRecord }> {
  const digest = await inputsKey(root, `${keyText(command, rule)}\0hs ${version}`, globs);
  const d = sharedDir(root);
  const found = d && !sawNothing(digest) ? loadCacheAt(d)[`support:${name}@${digest}`] : undefined;
  const entry = found && youngEnough(found.at, rule) ? found : undefined;
  return { digest, ...(entry ? { hit: { digest, at: entry.at, revision: entry.revision, ...(entry.output === undefined ? {} : { output: entry.output }), ...(entry.tests === undefined ? {} : { tests: entry.tests }) } } : {}) };
}

/** How many trees a task's pass is kept for: a few lanes and trunk are worked on in turn, and each one's gate would else forget the others' (NS-701). */
export const KEPT_PASSES = 8;

export function keepPass(root: string, name: string, digest: string, revision: string, output?: string, tests?: number) {
  const d = sharedDir(root);
  if (!d) return;
  try {
    const entry = { at: new Date().toISOString(), revision, result: "passed", ...(output === undefined ? {} : { output }), ...(tests === undefined ? {} : { tests }) };
    updateCache(d, (cache) => {
      const kept = Object.keys(cache).filter((k) => k.startsWith(`support:${name}@`)).sort((a, b) => cache[b]!.at.localeCompare(cache[a]!.at));
      for (const k of kept.slice(KEPT_PASSES - 1)) delete cache[k];
      cache[`support:${name}@${digest}`] = entry;
    });
  } catch {
    // a cache never fails a check
  }
}

/**
 * NS-762: what each measure's command last took, in ms, beside the support tasks' times in the shared git dir's durations.json, so that a landing
 * (in a worktree of its own) knows which of the release gate's bounds it can afford to look at.
 */
export function measureTime(root: string, name: string): number | undefined {
  const d = sharedDir(root);
  try {
    return d ? (JSON.parse(readFileSync(join(d, "durations.json"), "utf8")) as Record<string, number>)[`measure:${name}`] : undefined;
  } catch {
    return undefined;
  }
}

export function keepMeasureTime(root: string, name: string, ms: number) {
  const d = sharedDir(root);
  if (!d) return;
  try {
    mkdirSync(d, { recursive: true });
    let times: Record<string, number> = {};
    try {
      times = JSON.parse(readFileSync(join(d, "durations.json"), "utf8")) as Record<string, number>;
    } catch {}
    writeFileSync(join(d, "durations.json"), `${JSON.stringify({ ...times, [`measure:${name}`]: Math.round(ms) })}\n`);
  } catch {
    // a timing that cannot be kept never fails a measure
  }
}

let readOnly = 0;

/** Runs `f` with readings not recorded: a report that judges checks without running them leaves no history behind (NS-521). */
export async function withoutReadings<T>(f: () => Promise<T>): Promise<T> {
  readOnly++;
  try {
    return await f();
  } finally {
    readOnly--;
  }
}

/** The time a measure's `observed = "FILE#KEY"` names, as the file has it now; or why there is none (NS-795). */
export function sourceTime(root: string, observed: string): { file: string; at?: string; why?: string } {
  const [file = "", key = ""] = observed.split("#");
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(join(root, file), "utf8"));
  } catch (e) {
    return { file, why: existsSync(join(root, file)) ? `${file} is not JSON` : `${file} is not here` };
  }
  for (const k of key.split(".")) value = value !== null && typeof value === "object" && Object.hasOwn(value, k) ? (value as Record<string, unknown>)[k] : undefined;
  const at = typeof value === "string" || typeof value === "number" ? new Date(value) : undefined;
  return at && !Number.isNaN(at.getTime()) ? { file, at: at.toISOString() } : { file, why: `${file} has no time at ${key}` };
}

export function recordReading(root: string, r: Reading) {
  const d = dir(root);
  if (!d || readOnly) return;
  try {
    mkdirSync(d, { recursive: true });
    appendFileSync(join(d, "readings.ndjson"), `${JSON.stringify(r)}\n`);
    forget(root, "readings");
  } catch {
    // history is a convenience; it never fails a check
  }
}

/** The whole log, parsed once per request: the rows in order, and an index by kind and by kind and name (NS-609). */
function loadReadings(root: string): { all: Reading[]; by: Map<string, Reading[]> } {
  return snap(root, "readings", () => {
    counted("readings");
    const d = dir(root);
    const all: Reading[] =
      !d || !existsSync(join(d, "readings.ndjson"))
        ? []
        : readFileSync(join(d, "readings.ndjson"), "utf8")
            .split("\n")
            .filter(Boolean)
            .flatMap((l) => {
              try {
                const r = JSON.parse(l) as Reading | (Omit<Reading, "kind"> & { kind: "metric" });
                // Readings recorded before the rename keep their history as measures.
                return [r.kind === "metric" ? { ...r, kind: "measure" as const } : r];
              } catch {
                return [];
              }
            });
    const by = new Map<string, Reading[]>();
    for (const r of all) for (const k of [`${r.kind}`, `${r.kind}\0${r.name}`]) (by.get(k) ?? by.set(k, []).get(k)!).push(r);
    return { all, by };
  });
}

export function readings(root: string, filter?: { kind?: CheckKind; name?: string }): Reading[] {
  const { all, by } = loadReadings(root);
  if (!filter?.kind && !filter?.name) return [...all];
  // A name alone (no kind) is rare; it filters the whole log.
  if (!filter.kind) return all.filter((r) => r.name === filter.name);
  return [...(by.get(filter.name ? `${filter.kind}\0${filter.name}` : filter.kind) ?? [])];
}

/** One value per revision (the latest), oldest first: a trend that cached re-reads do not flatten. */
export function series(rs: Reading[], limit = 12): { revision: string; value: number; at: string }[] {
  const byRev = new Map<string, Reading>();
  for (const r of rs) if (typeof r.value === "number") byRev.set(r.revision, r);
  return [...byRev.values()]
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-limit)
    .map((r) => ({ revision: r.revision, value: r.value!, at: r.at }));
}

/** NS-927: the word of a ratchet's `compare` or `directions` that is neither direction, which would be read as one of them. */
export const mistakenDirection = (r: { compare?: string; directions?: Record<string, string> }): string | undefined =>
  [r.compare ?? "nonincreasing", ...Object.values(r.directions ?? {})].find((c) => !/non(in|de)creasing/.test(c));

/** NS-927: what is wrong with a ratchet that keeps no held value anywhere, or nothing when it does. */
export const noBaseline = (name: string, r: { source?: string; baseline?: unknown }): string | undefined =>
  r.source || r.baseline !== undefined ? undefined : `no baseline, so nothing it reads is judged: set baseline = "ratchets/${name}.json", then hs ratchets ${name} --update`;
