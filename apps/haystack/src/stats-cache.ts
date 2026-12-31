// The summary's computed data, kept in this checkout's haystack state so a repeat `hs stats` with nothing changed
// reads one file and starts no process (NS-521). Reading never writes evidence and never runs a gate.
//
// The key is made without git: HEAD and the refs as the files hold them, the git index, and the size and mtime of what
// the report reads (the register and atlas, the docs tree, the ratchet baselines, the local state that is not a cache).
// A file it does not stat, a test edited in place, can move the proof counts without moving the key, so an entry also
// expires after TTL_MS; HAYSTACK_FRESH=1 skips it.

import { EARLIER, INVOCATIONS, RUNNING } from "./invocations.ts";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { commonDirOf, gitDirOf, recordsIn } from "./gitmemo.ts";
import { siblingManifests } from "./providers.ts";
import { haystackDir } from "./state.ts";

export const TTL_MS = 30_000;
const FILE = "stats-cache.json";
const SCHEMA = 5;
/** Local state that changes with every run and is not something the report reads. */
const SKIP = new Set([FILE, INVOCATIONS, EARLIER, RUNNING, "facts.db", "facts.db-journal", "mirror", "receipts-archive.ndjson", "proofs.json.gz", "proofs.json.zst", "looks.json", "source-reads.json", "code-only.attributes", "later", "behind.txt", "proofs.ndjson", "cache.json", "reports", "history.json", "durations.json", "locks", "integration", "lanes", "judges", "evolution", "state.json", "within"]);

function stamp(path: string): string {
  try {
    const st = statSync(path);
    return `${path}:${st.size}:${st.mtimeMs}`;
  } catch {
    return `${path}:-`;
  }
}

function tree(dir: string, out: string[], skip?: Set<string>): void {
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return void out.push(`${dir}:-`);
  }
  for (const n of names) {
    if (skip?.has(n)) continue;
    const path = join(dir, n);
    let isDir = false;
    try {
      isDir = statSync(path).isDirectory();
    } catch {}
    if (isDir) tree(path, out);
    else out.push(stamp(path));
  }
}

/** The key for this report, or undefined when there is no repository to key it by (then nothing is cached). */
export function statsKey(root: string, config: HaystackConfig, extra: string): string | undefined {
  const git = gitDirOf(root);
  const common = commonDirOf(root);
  if (!git || !common) return undefined;
  const parts: string[] = [`v${SCHEMA}`, extra, readFileSync(join(git, "HEAD"), "utf8").trim()];
  parts.push(stamp(join(git, "index")), stamp(join(common, "packed-refs")));
  tree(join(common, "refs"), parts);
  parts.push(stamp(join(root, ".haystack")));
  for (const s of config.register?.sources ?? []) if (!s.startsWith("provider:")) parts.push(stamp(join(root, s)));
  tree(join(root, "docs"), parts);
  tree(join(root, "ratchets"), parts);
  // The past of a provider's register is part of the report (NS-811); the rest of the mirror is not.
  tree(join(recordsIn(common, root), "mirror", "register"), parts);
  for (const dir of new Set([recordsIn(git, root), recordsIn(common, root), join(common, "haystack")])) tree(dir, parts, SKIP);
  parts.push(...siblingManifests(root).map(stamp));
  return createHash("sha1").update(parts.join("\n")).digest("hex");
}

/** The stamp of the files a report declared it read (the proof files a pin names, the quarantine list: NS-607). */
export const depsStamp = (deps: string[]): string => createHash("sha1").update(deps.map(stamp).join("\n")).digest("hex");

/**
 * What was kept under `key`, when it is still fresh. `checkDeps`: the section asked for leans on the files the report read
 * outside the key's trees (proof files), so it is served only while those are as they were; a section that does not
 * (register, sprint, recent) is not made stale by them (NS-607).
 */
export function readStatsCache<T>(root: string, key: string | undefined, now = Date.now(), checkDeps = true): T | undefined {
  const dir = haystackDir(root);
  if (!key || !dir) return undefined;
  try {
    const kept = JSON.parse(readFileSync(join(dir, FILE), "utf8")) as { key: string; at: number; data: T; deps?: string[]; depsStamp?: string };
    if (checkDeps && kept.deps && kept.depsStamp !== depsStamp(kept.deps)) return undefined;
    return kept.key === key && now - kept.at >= 0 && now - kept.at < TTL_MS ? kept.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Adds a part to what is kept under `was` (NS-645: the health only --json shows), as old as the rest: a later part does not make the first look fresh.
 * It is kept under `key`, what is there now: making the part may itself refresh git's index, as making the report may.
 */
export function addToStatsCache(root: string, was: string | undefined, key: string | undefined, part: Record<string, unknown>, deps: string[]): void {
  const dir = haystackDir(root);
  if (!key || !dir) return;
  try {
    const kept = JSON.parse(readFileSync(join(dir, FILE), "utf8")) as { key: string; at: number; data: Record<string, unknown>; deps?: string[] };
    if (kept.key === was) writeStatsCache(root, key, { ...kept.data, ...part }, kept.at, [...new Set([...(kept.deps ?? []), ...deps])]);
  } catch {}
}

/** Keeps `data` under `key`; a failure to write is no failure of the report. */
export function writeStatsCache(root: string, key: string | undefined, data: unknown, now = Date.now(), deps: string[] = []): void {
  const dir = haystackDir(root);
  if (!key || !dir) return;
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `${FILE}.${process.pid}`);
    writeFileSync(tmp, JSON.stringify({ key, at: now, data, deps, depsStamp: depsStamp(deps) }));
    renameSync(tmp, join(dir, FILE));
  } catch {}
}
