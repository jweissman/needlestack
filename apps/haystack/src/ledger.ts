// The local receipt ledger: every capability Haystack runs leaves a compact
// receipt in <git-dir>/haystack/receipts.ndjson. It lives inside .git so it is
// per-clone, never committed, and needs no ignore rule. `hs stats` reads it to
// say what was last known about each gate without running anything.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Receipt } from "../../../packages/protocol/src/index.ts";
import { digestOf, type Envelope } from "./evidence.ts";

const KEEP = 500;

export interface LedgerEntry {
  run: string;
  capability: string;
  status: string;
  revision: string;
  runner: string;
  origin?: string;
  finished_at: string;
  /** A small digest of outputs: failures, stats, pins, ratchet readings. Never logs or patches. */
  digest: Record<string, unknown>;
}

/**
 * Where this clone keeps Haystack's local state: <git-dir>/haystack, resolved by git. In a linked worktree `.git` is a
 * pointer file, so `root/.git/haystack` cannot be created; every per-clone store goes through here (PR #2, N0).
 * Undefined outside a git repository.
 */
export function haystackDir(root: string): string | undefined {
  const r = Bun.spawnSync(["git", "rev-parse", "--git-dir"], { cwd: root, stderr: "ignore" });
  if (r.exitCode !== 0) return undefined;
  const dir = r.stdout.toString().trim();
  return join(isAbsolute(dir) ? dir : join(root, dir), "haystack");
}

/** A file in this clone's local state. Outside git it names root/.git/haystack, which writers create or skip. */
export const localState = (root: string, ...parts: string[]) => join(haystackDir(root) ?? join(root, ".git", "haystack"), ...parts);

export function ledgerPath(root: string): string | undefined {
  const dir = haystackDir(root);
  return dir ? join(dir, "receipts.ndjson") : undefined;
}

function digest(r: Receipt): Record<string, unknown> {
  const o = r.outputs as Record<string, any>;
  const out: Record<string, unknown> = {};
  if (Array.isArray(o.failures)) out.failures = o.failures.slice(0, 10);
  if (o.stats) out.stats = o.stats;
  if (Array.isArray(o.pins)) out.pins = o.pins.map((p: any) => ({ name: p.name, holds: p.holds }));
  if (Array.isArray(o.ratchets)) out.ratchets = o.ratchets.map((x: any) => ({ name: x.name, status: x.status, reading: x.reading, baseline: x.baseline, compare: x.compare }));
  if (Array.isArray(o.measures)) out.measures = o.measures.map((m: any) => ({ name: m.name, value: m.value, unit: m.unit }));
  if (typeof o.reason === "string") out.reason = o.reason;
  // The envelope's verdicts and tally (NS-296): enough to say fails from unknown later, never the observations.
  if (Array.isArray(o.evidence?.verdicts)) out.evidence = digestOf(o.evidence as Envelope);
  // An agent run's gates, and a ladder's attempts, with why each failed: the receipt explains itself (NS-180).
  if (Array.isArray(o.gates)) out.gates = o.gates.map((g: any) => ({ name: g.name, status: g.status, ...(g.why ? { why: g.why } : {}) }));
  if (Array.isArray(o.attempts)) out.attempts = o.attempts.map((a: any) => ({ profile: a.profile, status: a.status, ...(a.reason ? { reason: String(a.reason).slice(0, 400) } : {}) }));
  if (Array.isArray(o.tail)) out.result = o.tail.filter((l: string) => /\b(pass|fail|error)/i.test(l)).slice(-3).map((l: string) => l.trim());
  return out;
}

export function record(root: string, r: Receipt): void {
  const path = ledgerPath(root);
  if (!path) return;
  try {
    mkdirSync(join(path, ".."), { recursive: true });
    const entry: LedgerEntry = {
      run: r.run, capability: r.capability.name, status: r.status, revision: r.revision, runner: r.runner,
      origin: r.origin, finished_at: r.finished_at, digest: digest(r),
    };
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
    // Keep it bounded; trim rarely.
    if (Math.random() < 0.05) {
      const lines = readFileSync(path, "utf8").trim().split("\n");
      if (lines.length > KEEP) writeFileSync(path, `${lines.slice(-KEEP).join("\n")}\n`);
    }
  } catch {
    // The ledger is a convenience; it never fails a run.
  }
}

export function read(root: string): LedgerEntry[] {
  const path = ledgerPath(root);
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as LedgerEntry];
      } catch {
        return [];
      }
    });
}

/** The newest entry per capability. */
export function latest(entries: LedgerEntry[]): Map<string, LedgerEntry> {
  const out = new Map<string, LedgerEntry>();
  for (const e of entries) {
    const prior = out.get(e.capability);
    if (!prior || prior.finished_at <= e.finished_at) out.set(e.capability, e);
  }
  return out;
}
