// A long task that hs verify needs a number from, run while its asker does something else (NS-932). In a terminal hs verify answers with what it
// knows, starts the task in a process of its own, and says when to ask again. What is not measured yet is unknown, never a pass.

import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { alive } from "./lock.ts";
import { passFor, sharedDir } from "./measure.ts";
import { selfArgv } from "./self.ts";
import { span } from "./slots.ts";
import { localState } from "./state.ts";
import { since } from "./style.ts";
import { toolVersion } from "./version.ts";

/** One for each task and worktree: a run for files that have changed since is let finish before another starts. */
interface Job { digest: string; pid: number; at: string; /** Set by the run as it ends. */ ended?: string; code?: number; /** How long the last one that ended took. */ took?: number }

const JOB = "HS_LATER_JOB";
const file = (root: string, task: string, kind: "json" | "log") => localState(root, "later", `${task}.${kind}`);
const readJob = (path: string): Job | undefined => {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Job;
  } catch {
    return undefined;
  }
};

/** In the run itself: takes the job's file out of the environment, so that no hs the task starts takes itself for it, and gives what to call at the end. */
export function asJob(): ((code: number) => void) | undefined {
  const path = process.env[JOB];
  if (!path) return undefined;
  delete process.env[JOB];
  return (code) => {
    const job = readJob(path);
    if (job) writeFileSync(path, JSON.stringify({ ...job, ended: new Date().toISOString(), code, took: Date.now() - Date.parse(job.at) } satisfies Job));
  };
}

function start(root: string, task: string, digest: string, took?: number): Job {
  const path = file(root, task, "json");
  mkdirSync(dirname(path), { recursive: true });
  const log = openSync(file(root, task, "log"), "w");
  try {
    // From a folder of hs's own: the repository's bunfig.toml and .env are not for hs (NS-466). Detached: it outlives the terminal.
    const p = Bun.spawn([...selfArgv(), "--root", root, "verify", "--foreground"], { cwd: dirname(path), env: { ...process.env, [JOB]: path }, stdin: "ignore", stdout: log, stderr: log, detached: true });
    p.unref();
    const job: Job = { digest, pid: p.pid, at: new Date().toISOString(), ...(took ? { took } : {}) };
    writeFileSync(path, JSON.stringify(job));
    return job;
  } finally {
    closeSync(log);
  }
}

/** How long the task last took: in the background here, else in a gate of this clone. */
export function lastTook(root: string, task: string): number | undefined {
  const own = readJob(file(root, task, "json"))?.took;
  if (own !== undefined) return own;
  try {
    return (JSON.parse(readFileSync(join(sharedDir(root) ?? "", "durations.json"), "utf8")) as Record<string, number>)[`gate:repo:${task}`];
  } catch {
    return undefined;
  }
}

/** The run for these files: started, still going, or ended without a pass that could be kept. Each in a line or a few, with when to ask again. */
export async function later(ctx: { root: string; config: HaystackConfig }, name: string): Promise<string[]> {
  const task = ctx.config.support![name]!;
  const { digest } = await passFor(ctx.root, name, task.command, task.cache_inputs!, toolVersion().version, task);
  const job = readJob(file(ctx.root, name, "json"));
  const log = file(ctx.root, name, "log");
  const running = job && !job.ended && alive(job.pid);
  if (job && !running && job.digest === digest) {
    const said = existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n").slice(0, 20) : [];
    return [`repo:${name} ended ${job.ended ? `${since(job.ended)} without a pass on these files` : "before it was done"}. It said:`, ...said.map((l) => `  ${l}`), `all of it: ${log}`, "hs verify --foreground runs it again"];
  }
  const now = running ? job : start(ctx.root, name, digest, job?.took);
  const took = lastTook(ctx.root, name);
  const left = took === undefined ? undefined : took - (Date.now() - Date.parse(now.at));
  const eta = left === undefined ? "how long it takes is not known here; ask again" : left < 5000 ? "it should end any moment" : `check back in about ${span(Math.ceil(left / 10_000) * 10_000)}`;
  const state = !running ? "runs in the background now" : `has run in the background for ${span(Date.now() - Date.parse(now.at))}${now.digest === digest ? "" : ", on files that have changed since"}`;
  return [`repo:${name} ${state}: ${eta}, with hs verify`, "hs verify --foreground stays until it is done"];
}
