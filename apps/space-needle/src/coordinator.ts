// The outer loop: a durable job, a pilot choosing bounded operations, a runner
// executing named capabilities, receipts updating project state. Authority is
// enforced here — a pilot's request never bypasses it.

import { readHaystackConfig, type NeedleConfig, type Receipt, type RunEvent } from "../../../packages/protocol/src/index.ts";
import { makePilot, type Pilot, type Turn } from "./pilots.ts";
import { connectStdio, type Runner } from "./runner-client.ts";
import type { Job, JobKind, Store } from "./store.ts";

export const READ_ONLY = ["repository:read"];

export type Progress =
  | { type: "job"; job: Job }
  | { type: "decision"; text: string }
  | { type: "event"; event: RunEvent }
  | { type: "receipt"; receipt: Receipt }
  | { type: "held"; text: string }
  | { type: "finish"; job: Job };

export interface Coordinator {
  root: string;
  config: NeedleConfig;
  store: Store;
  /** Injected for tests; defaults to spawning the configured stdio runner. */
  connect?: (root: string, config: NeedleConfig) => Promise<Runner>;
}

export interface JobOptions {
  kind?: JobKind;
  pilot?: string | Pilot;
  runner?: string;
  allow?: string[];
  origin?: string;
  maxSteps?: number;
  onProgress?: (p: Progress) => void;
}

const runId = () => `run-${Bun.randomUUIDv7().slice(-12)}`;

async function connect(c: Coordinator, runnerName: string): Promise<Runner> {
  if (c.connect) return c.connect(c.root, c.config);
  return connectStdio(c.root, c.config.runner?.[runnerName]);
}

function permitted(perms: string[], allowed: string[]): string[] {
  return perms.filter((p) => !allowed.includes(p));
}

function finish(c: Coordinator, job: Job, status: Job["status"], summary: string, opts: JobOptions): Job {
  c.store.updateJob(job.id, { status, summary });
  const done = c.store.job(job.id)!;
  opts.onProgress?.({ type: "finish", job: done });
  return done;
}

async function execute(c: Coordinator, runner: Runner, job: Job, capability: string, inputs: Record<string, string> | undefined, opts: JobOptions) {
  const run = runId();
  c.store.trace(job.id, "coordinator", "call", `${capability} → ${runner.hello.runner}`, { run, inputs });
  const receipt = await runner.run({ id: `req-${run}`, job: String(job.id), run, capability, inputs, revision: runner.hello.revision }, (e) => {
    c.store.recordEvent(e);
    opts.onProgress?.({ type: "event", event: e });
  });
  c.store.recordReceipt(receipt, job.id);
  c.store.trace(job.id, runner.hello.runner, "receipt", `${capability} ${receipt.status}`, { run });
  opts.onProgress?.({ type: "receipt", receipt });
  return receipt;
}

/** `needle run CAP`: a job with no pilot. Still durable, still bounded by authority. */
export async function runCapability(c: Coordinator, capability: string, inputs: Record<string, string>, opts: JobOptions = {}): Promise<Job> {
  const runnerName = opts.runner ?? "local";
  const allowed = [...READ_ONLY, ...(opts.allow ?? [])];
  const job = c.store.createJob({ goal: `run ${capability}`, kind: "run", runner: runnerName, origin: opts.origin ?? "cli" });
  opts.onProgress?.({ type: "job", job });
  let runner: Runner;
  try {
    runner = await connect(c, runnerName);
  } catch (e) {
    return finish(c, job, "failed", `runner unavailable: ${(e as Error).message}`, opts);
  }
  try {
    c.store.sawRunner(runner.hello);
    c.store.updateJob(job.id, { runner: runner.hello.runner });
    const ad = runner.hello.capabilities.find((x) => x.name === capability);
    if (!ad) return finish(c, job, "failed", `${runner.hello.runner} does not advertise ${capability}`, opts);
    const missing = permitted(ad.permissions, allowed);
    if (missing.length) {
      const text = `${capability} needs ${missing.join(", ")}; re-run with --allow ${missing.join(",")}`;
      c.store.trace(job.id, "coordinator", "held", text);
      opts.onProgress?.({ type: "held", text });
      return finish(c, job, "needs-decision", text, opts);
    }
    const receipt = await execute(c, runner, job, capability, inputs, opts);
    return finish(c, job, receipt.status === "passed" ? "done" : "failed", `${capability} ${receipt.status}`, opts);
  } finally {
    await runner.close();
  }
}

/** `needle task GOAL` / `needle ask QUESTION`: a pilot directs bounded work toward a goal. */
export async function runTask(c: Coordinator, goal: string, opts: JobOptions = {}): Promise<Job> {
  const kind = opts.kind ?? "task";
  const pilotName = typeof opts.pilot === "string" ? opts.pilot : (opts.pilot?.name ?? "test");
  const pilot = typeof opts.pilot === "object" ? opts.pilot : makePilot(pilotName, c.config.pilot);
  const runnerName = opts.runner ?? "local";
  // An `ask` is read-only whatever was allowed.
  const allowed = kind === "ask" ? READ_ONLY : [...READ_ONLY, ...(opts.allow ?? [])];
  const maxSteps = opts.maxSteps ?? c.config.pilot?.[pilotName]?.max_steps ?? 6;

  const job = c.store.createJob({ goal, kind, pilot: pilot.name, runner: runnerName, origin: opts.origin ?? "cli" });
  opts.onProgress?.({ type: "job", job });
  c.store.trace(job.id, "coordinator", "plan", `pilot ${pilot.name}; allowed ${allowed.join(", ")}; up to ${maxSteps} steps`);

  let runner: Runner;
  try {
    runner = await connect(c, runnerName);
  } catch (e) {
    return finish(c, job, "failed", `runner unavailable: ${(e as Error).message}`, opts);
  }
  try {
    c.store.sawRunner(runner.hello);
    c.store.updateJob(job.id, { runner: runner.hello.runner });
    const history: Turn[] = [];
    for (let step = 0; step < maxSteps; step++) {
      let decision;
      try {
        decision = await pilot.next({
          project: c.config.repository.id,
          revision: runner.hello.revision,
          goal,
          kind: kind === "ask" ? "ask" : "task",
          capabilities: runner.hello.capabilities,
          allowed,
          messages: c.store.messages(10, `job:${job.id}`).map((m) => `${m.author}: ${m.body}`),
          history,
        });
      } catch (e) {
        c.store.trace(job.id, pilot.name, "error", (e as Error).message);
        return finish(c, job, "failed", `pilot error: ${(e as Error).message}`, opts);
      }

      if (decision.type === "finish") {
        c.store.trace(job.id, pilot.name, "finish", decision.summary, { outcome: decision.outcome });
        return finish(c, job, decision.outcome === "done" ? "done" : "failed", decision.summary, opts);
      }
      if (decision.type === "ask") {
        c.store.trace(job.id, pilot.name, "ask", decision.question);
        c.store.postMessage(decision.question, pilot.name, `job:${job.id}`);
        return finish(c, job, "needs-decision", decision.question, opts);
      }

      const text = `${decision.capability}${decision.why ? ` — ${decision.why}` : ""}`;
      c.store.trace(job.id, pilot.name, "plan", text, decision);
      opts.onProgress?.({ type: "decision", text });
      const ad = runner.hello.capabilities.find((x) => x.name === decision.capability);
      const missing = ad ? permitted(ad.permissions, allowed) : [];
      if (!ad || missing.length) {
        const refused = !ad ? `${decision.capability} is not advertised by ${runner.hello.runner}` : `${decision.capability} needs ${missing.join(", ")}, which this job was not granted`;
        c.store.trace(job.id, "coordinator", "held", refused);
        opts.onProgress?.({ type: "held", text: refused });
        // A refused effect stops for a person; the pilot cannot talk its way past it.
        if (ad) return finish(c, job, "needs-decision", `${refused}. Re-run with --allow ${missing.join(",")} to grant it.`, opts);
        history.push({ decision, refused });
        continue;
      }
      const receipt = await execute(c, runner, job, decision.capability, decision.inputs, opts);
      history.push({ decision, receipt });
    }
    c.store.trace(job.id, "coordinator", "held", `step budget of ${maxSteps} exhausted`);
    return finish(c, job, "needs-decision", `step budget of ${maxSteps} exhausted before the pilot finished`, opts);
  } finally {
    await runner.close();
  }
}

// ---------------------------------------------------------------------------
// Agent jobs: queued here, claimed by a listening Haystack actor, applied by a person.

export async function agentProfiles(root: string): Promise<string[]> {
  try {
    return Object.keys((await readHaystackConfig(root)).agent ?? {});
  } catch {
    return [];
  }
}

export async function dispatchAgent(c: Coordinator, goal: string, opts: { agent: string; origin: string }): Promise<Job> {
  if (!goal.trim()) throw new Error("an agent job needs a goal");
  const profiles = await agentProfiles(c.root);
  if (!profiles.includes(opts.agent))
    throw new Error(`no agent profile "${opts.agent}" in .haystack (have: ${profiles.join(", ") || "none"})`);
  const job = c.store.createJob({ goal, kind: "agent", pilot: opts.agent, origin: opts.origin, status: "queued" });
  c.store.trace(job.id, opts.origin, "dispatch", `queued for agent ${opts.agent}; waiting for a listening runner`);
  return job;
}

export function cancelJob(c: Coordinator, id: number, by: string): Job {
  const job = c.store.job(id);
  if (!job) throw new Error(`no job ${id}`);
  if (job.status !== "queued" && job.status !== "running") throw new Error(`job ${id} is already ${job.status}`);
  c.store.updateJob(id, { status: "cancelled", summary: `cancelled by ${by}` });
  c.store.trace(id, by, "held", "cancelled");
  return c.store.job(id)!;
}

/** The patch an agent job produced, with the gate receipts it must be judged by. */
export function agentResult(c: Coordinator, id: number) {
  const run = c.store.runs({ jobId: id, limit: 1 })[0];
  if (!run) return null;
  const o = run.receipt.outputs as { patch?: string | null; stat?: string; files?: number; gates?: { name: string; status: string }[]; summary?: string | null; workspace?: string };
  return { run, patch: o.patch ?? null, stat: o.stat ?? "", files: o.files ?? 0, gates: o.gates ?? [], summary: o.summary ?? null, workspace: o.workspace };
}

/** Applying an agent's patch is a person's act: it touches the real repository. */
export async function applyAgentPatch(c: Coordinator, id: number, opts: { by: string; force?: boolean }): Promise<string> {
  const result = agentResult(c, id);
  if (!result?.patch) throw new Error(`job ${id} has no patch to apply`);
  const failing = result.gates.filter((g) => g.status !== "passed");
  if (failing.length && !opts.force) throw new Error(`gates did not pass (${failing.map((g) => g.name).join(", ")}); use --force to apply anyway`);
  const path = `${c.root}/.needle/job-${id}.patch`;
  await Bun.write(path, result.patch);
  const check = Bun.spawnSync(["git", "apply", "--check", path], { cwd: c.root, stderr: "pipe" });
  if (check.exitCode !== 0) throw new Error(`patch does not apply cleanly: ${check.stderr.toString().trim()}`);
  const apply = Bun.spawnSync(["git", "apply", path], { cwd: c.root, stderr: "pipe" });
  if (apply.exitCode !== 0) throw new Error(`git apply failed: ${apply.stderr.toString().trim()}`);
  c.store.trace(id, opts.by, "apply", `applied ${result.files} files${opts.force ? " (forced past gates)" : ""}`, { stat: result.stat });
  c.store.updateJob(id, { summary: `applied by ${opts.by}: ${result.stat.split("\n").at(-1)?.trim()} — ${(result.summary ?? "agent change").split("\n")[0]}` });
  return result.stat;
}
