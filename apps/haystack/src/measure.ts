// Measurement memory: a content-addressed cache for pins, ratchets and measures,
// and a history of every reading. Both live in <git-dir>/haystack beside the
// receipt ledger: per clone, never committed.
//
// A check that declares `inputs` (globs) is cached by the hash of its command
// and the contents of those files: unchanged inputs, unchanged answer. A check
// without inputs always runs — Haystack will not guess what it depends on.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { haystackDir } from "./ledger.ts";

export type CheckKind = "pin" | "ratchet" | "measure";

export interface Reading {
  kind: CheckKind;
  name: string;
  at: string;
  revision: string;
  value?: number;
  holds?: boolean;
  cached: boolean;
}

function dir(root: string): string | undefined {
  return haystackDir(root);
}

/** sha256 over the command and every matched input file's path and contents. */
export async function inputsKey(root: string, command: string, inputs: string[]): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(command);
  const files = new Set<string>();
  for (const pattern of inputs)
    for await (const path of new Bun.Glob(pattern).scan({ cwd: root, dot: true }))
      if (!path.includes("node_modules/") && !path.startsWith(".git/")) files.add(path);
  for (const path of [...files].sort()) {
    hasher.update(`\0${path}\0`);
    hasher.update(await Bun.file(join(root, path)).arrayBuffer());
  }
  return `${files.size}:${hasher.digest("hex").slice(0, 24)}`;
}

type CacheFile = Record<string, { at: string; revision: string; result: unknown }>;

function loadCache(root: string): CacheFile {
  const d = dir(root);
  if (!d || !existsSync(join(d, "cache.json"))) return {};
  try {
    return JSON.parse(readFileSync(join(d, "cache.json"), "utf8")) as CacheFile;
  } catch {
    return {};
  }
}

function saveCache(root: string, cache: CacheFile) {
  const d = dir(root);
  if (!d) return;
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "cache.json"), JSON.stringify(cache));
}

export interface CacheOptions {
  root: string;
  revision: string;
  fresh?: boolean;
  /** Reuse only: on a miss, `compute` answers but nothing is kept (a read that must not run anything, NS-343). */
  peek?: boolean;
}

/** Runs `compute` unless a result for the same command and inputs is cached. */
export async function cached<T>(
  opts: CacheOptions,
  id: string,
  command: string,
  inputs: string[] | undefined,
  compute: () => Promise<T>,
): Promise<{ result: T; cached: boolean; key?: string }> {
  if (!inputs?.length) return { result: await compute(), cached: false };
  const key = `${id}@${await inputsKey(opts.root, command, inputs)}`;
  const cache = loadCache(opts.root);
  if (!opts.fresh && cache[key]) return { result: cache[key].result as T, cached: true, key };
  const result = await compute();
  if (opts.peek) return { result, cached: false, key };
  // Keep only the newest entry per check.
  for (const k of Object.keys(cache)) if (k.startsWith(`${id}@`)) delete cache[k];
  cache[key] = { at: new Date().toISOString(), revision: opts.revision, result };
  saveCache(opts.root, cache);
  return { result, cached: false, key };
}

export function recordReading(root: string, r: Reading) {
  const d = dir(root);
  if (!d) return;
  try {
    mkdirSync(d, { recursive: true });
    appendFileSync(join(d, "readings.ndjson"), `${JSON.stringify(r)}\n`);
  } catch {
    // history is a convenience; it never fails a check
  }
}

export function readings(root: string, filter?: { kind?: CheckKind; name?: string }): Reading[] {
  const d = dir(root);
  if (!d || !existsSync(join(d, "readings.ndjson"))) return [];
  return readFileSync(join(d, "readings.ndjson"), "utf8")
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
    })
    .filter((r) => (!filter?.kind || r.kind === filter.kind) && (!filter?.name || r.name === filter.name));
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

const BARS = "▁▂▃▄▅▆▇█";
export function sparkline(values: number[]): string {
  if (!values.length) return "";
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return values.map((v) => (hi === lo ? BARS[3] : BARS[Math.round(((v - lo) / (hi - lo)) * (BARS.length - 1))])).join("");
}
