// What a gate says while it runs, how long its tasks took, and so the order it runs them in. None of it can change a verdict.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RequirementResult } from "./gate-rules.ts";
import { commonDirOf, recordsIn } from "./gitmemo.ts";
import { isPure } from "./state.ts";

/** Minutes and seconds, for a progress line. */
export const took = (ms: number) => (ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`);

/**
 * A gate that runs long says what it is doing (NS-518): when hs landing run or hs land turns it on in this process
 * (showGateProgress), or HAYSTACK_PROGRESS is set by whoever runs hs, one line on stderr as each requirement starts and
 * one as it ends, with its time. stdout and the receipt are unchanged. It is a switch in this process, never an
 * environment variable hs sets: the land gate's test suite inherited one and every spawned hs --json printed progress.
 */
/** In a landing, what is over sooner than this is said only where it did not pass: a batch tried over and over, to find the lane to blame, was pages of what was quick and well (NS-1134). */
const QUICK_MS = 2_000;
let progressOn = false;
export function showGateProgress(on = true): void {
  progressOn = on;
}
export function gateProgress(gate: string): ((req: string) => (r: Pick<RequirementResult, "passed" | "notRun" | "observations">) => void) | undefined {
  if (!progressOn && !process.env.HAYSTACK_PROGRESS) return undefined;
  const at = () => new Date().toTimeString().slice(0, 8);
  return (req) => {
    const started = performance.now();
    const begins = `${at()} gate ${gate} · ${req} …`;
    const quick = process.env.HAYSTACK_PROGRESS ? undefined : setTimeout(() => console.error(begins), QUICK_MS);
    if (!quick) console.error(begins);
    return (r) => {
      clearTimeout(quick);
      if (quick && r.passed && performance.now() - started < QUICK_MS) return;
      // What was not run now says whose pass it is: "0.0s" read as if nothing had been checked (NS-789).
      const reused = r.observations?.find((o) => o.id === req && o.execution === "reused")?.reused;
      console.error(`${at()} gate ${gate} · ${r.notRun ? "–" : r.passed ? "✓" : "✗"} ${req} ${reused ?? took(performance.now() - started)}`);
    };
  };
}

/** Where this clone times its support tasks: the shared git dir's haystack/durations.json, so a linked worktree (a landing's) reads what the main one recorded. */
export function timesPath(root: string): string | undefined {
  if (isPure()) return undefined;
  // NS-596: read from .git's files (gitmemo), not a `git rev-parse` process; the same directory git names.
  const common = commonDirOf(root);
  return common ? join(recordsIn(common, root), "durations.json") : undefined;
}

const TIMES = "gate:";
/** Whether a requirement is a support task: the only ones that are timed. */
const isTask = (req: string) => req.trim().startsWith("repo:");

export function readTimes(file: string | undefined): Record<string, number> {
  try {
    return file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/**
 * The order a gate runs its requirements in (NS-525): built-ins first (lint, pins, ratchets, boundaries, register rules, ...),
 * then `repo:TASK` shortest recorded time first. Times within 1 s tie and keep declared order; a task with no record ties with
 * everything, so a first run keeps declared order. Fail-fast gates pass a 40 ms `tie`: stopping early is the point, so a task
 * clearly cheaper by record goes first. Returns indexes into `reqs`.
 */
export function runOrder(reqs: string[], times: Record<string, number>, tie = 1000): number[] {
  const order = reqs.map((_, i) => i).filter((i) => !isTask(reqs[i]!));
  const rest = reqs.map((_, i) => i).filter((i) => isTask(reqs[i]!));
  const t = (i: number) => times[`${TIMES}${reqs[i]!.trim()}`];
  while (rest.length) {
    // The first declared task that no other is known to beat by more than a second.
    const at = rest.findIndex((c) => !rest.some((o) => t(c) !== undefined && t(o) !== undefined && t(c)! - t(o)! > tie));
    order.push(...rest.splice(at < 0 ? 0 : at, 1));
  }
  return order;
}

/** Keeps how long a task took. One answered from a cache, or not run, says nothing of its cost. */
export function timeOf(req: string, r: RequirementResult, ms: number): Record<string, number> {
  return isTask(req) && !r.notRun && !r.observations?.some((o) => o.execution === "reused") ? { [`${TIMES}${req.trim()}`]: Math.round(ms) } : {};
}

export function keepTimes(file: string | undefined, timed: Record<string, number>): void {
  if (!file || !Object.keys(timed).length) return;
  try {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ ...readTimes(file), ...timed })}\n`);
  } catch {
    // a timing that cannot be kept is not worth failing a gate for
  }
}
