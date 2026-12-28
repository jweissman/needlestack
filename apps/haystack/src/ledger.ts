// The local receipt ledger: every capability Haystack runs leaves a compact
// receipt in <git-dir>/haystack/receipts.ndjson. It lives inside .git so it is
// per-clone, never committed, and needs no ignore rule. `hs stats` reads it to
// say what was last known about each gate without running anything.

import { counted, forget, snap } from "./gitmemo.ts";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Receipt } from "../../../packages/protocol/src/index.ts";
import { digestOf, type Envelope } from "./evidence.ts";

const KEEP = 500;
/** A support receipt keeps this many output lines, each cut at this many characters: the receipt stays small. */
export const SUPPORT_TAIL = 20;
const LINE = 300;

/** What a person needs of one support run (NS-372): the definition, the inputs, the time, the ending and the output's tail. */
export interface SupportReceipt {
  /** The digest of the task's definition (command, timeout, permissions) the run used. */
  definition: string;
  started_at: string;
  duration_ms: number;
  /** ran: the command ran; cached: a passing result at the same inputs digest was reused (the command did not run). */
  execution: "ran" | "cached";
  /** The digest of the files the task declares it reads (cache_inputs), when it declares any. */
  inputs_digest?: string;
  /** hs does not retry a support task: always 0, so a reader need not wonder. */
  retries: number;
  exit_code?: number;
  /** How it ended: passed, failed (a nonzero exit), timeout, signal (killed), refused (the sandbox), cancelled, error. */
  ending: string;
  /** For a cached run: where the reused pass was taken. */
  cached_from?: { at: string; revision: string };
  /** The last lines of output, kept when it did not pass. */
  tail?: string[];
}

function supportOf(r: Receipt): SupportReceipt | undefined {
  if (!r.capability.name.startsWith("repo:")) return undefined;
  const o = r.outputs as { tail?: unknown; outcome?: string; inputs_digest?: string; cached?: { at: string; revision: string }; reason?: string };
  const lines = Array.isArray(o.tail) ? o.tail.map((l) => String(l).slice(0, LINE)).slice(-SUPPORT_TAIL) : typeof o.reason === "string" ? [o.reason.slice(0, LINE)] : [];
  const ending = o.cached ? "passed" : r.status === "passed" ? "passed" : o.outcome === "timeout" || o.outcome === "signal" || o.outcome === "refused" ? o.outcome : r.status === "failed" ? "failed" : r.status;
  return {
    definition: r.capability.version,
    started_at: r.started_at,
    duration_ms: Math.max(0, Date.parse(r.finished_at) - Date.parse(r.started_at)),
    execution: o.cached ? "cached" : "ran",
    ...(o.inputs_digest ? { inputs_digest: o.inputs_digest } : {}),
    retries: 0,
    ...(typeof r.exit_code === "number" ? { exit_code: r.exit_code } : {}),
    ending,
    ...(o.cached ? { cached_from: o.cached } : {}),
    ...(r.status !== "passed" && lines.length ? { tail: lines } : {}),
  };
}

export interface LedgerEntry {
  run: string;
  capability: string;
  status: string;
  revision: string;
  runner: string;
  origin?: string;
  finished_at: string;
  /** The worktree's input digest when the run finished (worktree.ts, NS-429): "clean" or "dirty:…". Absent on older receipts. */
  inputs?: string;
  /** NS-372: a support task's receipt for a person (supportReceipt); absent on other capabilities and older receipts. */
  support?: SupportReceipt;
  /** A small digest of outputs: failures, stats, pins, ratchet readings. Never logs or patches. */
  digest: Record<string, unknown>;
}

// The directory and its stores are owned by state.ts (NS-297); re-exported for the modules that read them here.
export { haystackDir, localState } from "./state.ts";
import { haystackDir, stampSchemas } from "./state.ts";
import { worktreeDigest } from "./worktree.ts";

export function ledgerPath(root: string): string | undefined {
  const dir = haystackDir(root);
  return dir ? join(dir, "receipts.ndjson") : undefined;
}

function digest(r: Receipt): Record<string, unknown> {
  const o = r.outputs as Record<string, any>;
  const out: Record<string, unknown> = {};
  if (Array.isArray(o.failures)) out.failures = o.failures.slice(0, 10);
  if (o.stats) out.stats = o.stats;
  // NS-406: a tally and the pins that did not hold. One entry per pin made a receipt 27 KB here; the rest is in evidence/verify.json.
  if (Array.isArray(o.pins)) {
    out.pins = o.pins.filter((p: any) => !p.holds).slice(0, 50).map((p: any) => ({ name: p.name, holds: p.holds }));
    out.pins_tally = { total: o.pins.length, held: o.pins.filter((p: any) => p.holds).length };
  }
  if (Array.isArray(o.ratchets)) out.ratchets = o.ratchets.map((x: any) => ({ name: x.name, status: x.status, reading: x.reading, baseline: x.baseline, compare: x.compare, ...(x.stale ? { stale: true } : {}) }));
  if (Array.isArray(o.measures)) out.measures = o.measures.map((m: any) => ({ name: m.name, value: m.value, unit: m.unit }));
  // NS-942: which tests failed, so that a later failure can say whether it is the first.
  if (Array.isArray(o.failed)) out.failed = o.failed.slice(0, 50).map((f: any) => ({ spec: f.spec, test: f.test }));
  if (typeof o.reason === "string") out.reason = o.reason;
  // A support task's exit code: how a trunk-status task says red (exit 1) from could-not-say (NS-369).
  if (typeof r.exit_code === "number") out.exit_code = r.exit_code;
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
    stampSchemas(join(path, ".."));
    const entry: LedgerEntry = {
      run: r.run, capability: r.capability.name, status: r.status, revision: r.revision, runner: r.runner,
      origin: r.origin, finished_at: r.finished_at, inputs: worktreeDigest(root), digest: digest(r),
    };
    const support = supportOf(r);
    if (support) entry.support = support;
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
    forget(root, "ledger");
    // Keep it bounded; trim rarely.
    if (Math.random() < 0.05) {
      const lines = readFileSync(path, "utf8").trim().split("\n");
      if (lines.length > KEEP) {
        // The trimmed receipts move to the archive, first, so a crash between the two writes repeats a line and loses none (NS-658).
        appendFileSync(join(path, "..", "receipts-archive.ndjson"), `${lines.slice(0, -KEEP).join("\n")}\n`);
        writeFileSync(path, `${lines.slice(-KEEP).join("\n")}\n`);
      }
      forget(root, "ledger");
    }
  } catch {
    // The ledger is a convenience; it never fails a run.
  }
}

export function read(root: string): LedgerEntry[] {
  return [...snap(root, "ledger", () => replay(root))];
}

function replay(root: string): LedgerEntry[] {
  counted("ledger");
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
