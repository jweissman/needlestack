// The outer loop: a durable job, a pilot choosing bounded operations, a runner
// executing named capabilities, receipts updating project state. Authority is
// enforced here — a pilot's request never bypasses it.

import { readHaystackConfig, type Receipt, type RunEvent } from "../../../packages/protocol/src/index.ts";
import { type NeedleConfig } from "./config.ts";
import { makePilot, type Pilot, type Turn } from "./pilots.ts";
import { connectStdio, type Runner } from "./runner-client.ts";
import { brief, plan, type PlanItem } from "./plan.ts";
import { gatherPointers, renderPointers } from "./from-hs/pointers.ts";
import { facetOf, type Facet } from "../../haystack/src/health.ts";
import { readNominations } from "../../haystack/src/nominations.ts";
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
  // "unknown" (NS-359) is reached by no grant, not even --allow unknown: only a person at the terminal runs it.
  return perms.filter((p) => p === "unknown" || !allowed.includes(p));
}

/** What to do about a refusal: unknown (declared or absent, NS-367) is reached by no --allow, so name the real fix. */
function remedy(missing: string[]): string {
  return missing.includes("unknown")
    ? "its permissions are unknown (none declared in .haystack, or declared unknown) and no --allow reaches it; add permissions = [...] to its [support.NAME] in .haystack, or run it with hs from the terminal"
    : `re-run with --allow ${missing.join(",")}`;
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
  const job = c.store.createJob({ goal: `run ${capability}`, kind: "run", runner: runnerName, origin: opts.origin ?? "cli", agentProfile: `runner:${runnerName}` });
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
      const text = `${capability} needs ${missing.join(", ")}; ${remedy(missing)}`;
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

  const job = c.store.createJob({ goal, kind, pilot: pilot.name, runner: runnerName, origin: opts.origin ?? "cli", agentProfile: pilot.name });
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
        if (ad) return finish(c, job, "needs-decision", `${refused}. ${remedy(missing)}`, opts);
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
    const h = await readHaystackConfig(root);
    // "ladder": cheapest agent first, climbing only when stuck ([work] ladder, run by hs work).
    return [...Object.keys(h.agent ?? {}), ...(h.work?.ladder?.length ? ["ladder"] : [])];
  } catch {
    return [];
  }
}

export async function dispatchAgent(c: Coordinator, goal: string, opts: { agent: string; origin: string; subject?: string }): Promise<Job> {
  if (!goal.trim()) throw new Error("an agent job needs a goal");
  const profiles = await agentProfiles(c.root);
  if (!profiles.includes(opts.agent))
    throw new Error(`no agent profile "${opts.agent}" in .haystack (have: ${profiles.join(", ") || "none"})`);
  const job = c.store.createJob({ goal, kind: "agent", pilot: opts.agent, origin: opts.origin, status: "queued", subject: opts.subject, agentProfile: `agent:${opts.agent}` });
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
  const run = c.store.runs({ jobId: id, limit: 50 }).find((r) => r.capability.startsWith("agent:"));
  if (!run) return null;
  const o = run.receipt.outputs as { patch?: string | null; stat?: string; files?: number; gates?: { name: string; status: string }[]; summary?: string | null; workspace?: string };
  return { run, patch: o.patch ?? null, stat: o.stat ?? "", files: o.files ?? 0, gates: o.gates ?? [], summary: o.summary ?? null, workspace: o.workspace };
}

/** Applying an agent's patch is a person's act: it touches the real repository. */
export async function applyAgentPatch(
  c: Coordinator,
  id: number,
  opts: { by: string; force?: boolean; close?: boolean; commit?: boolean },
): Promise<string> {
  const result = agentResult(c, id);
  if (!result?.patch) throw new Error(`job ${id} has no patch to apply`);
  const failing = result.gates.filter((g) => g.status !== "passed");
  if (failing.length && !opts.force) throw new Error(`gates did not pass (${failing.map((g) => g.name).join(", ")}); use --force to apply anyway`);
  const job = c.store.job(id)!;
  if (opts.commit) {
    // Only the files this commit will contain must be clean; unrelated work in progress (a note, a draft) may stay.
    const touched = [...result.patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1]!, m[2]!]);
    if (opts.close && job.subject) touched.push(...(await registerSources(c.root)));
    const dirty = Bun.spawnSync(["git", "status", "--porcelain", "--", ...new Set(touched)], { cwd: c.root }).stdout.toString().trim();
    if (dirty) throw new Error(`--commit needs these files clean first:\n${dirty}`);
  }
  const path = `${c.root}/.needle/job-${id}.patch`;
  await Bun.write(path, result.patch);
  const check = Bun.spawnSync(["git", "apply", "--check", path], { cwd: c.root, stderr: "pipe" });
  if (check.exitCode !== 0) throw new Error(`patch does not apply cleanly to the live tree (stale?): ${check.stderr.toString().trim()}`);
  const apply = Bun.spawnSync(["git", "apply", path], { cwd: c.root, stderr: "pipe" });
  if (apply.exitCode !== 0) throw new Error(`git apply failed: ${apply.stderr.toString().trim()}`);
  c.store.trace(id, opts.by, "apply", `applied ${result.files} files${opts.force ? " (forced past gates)" : ""}`, { stat: result.stat });
  const notes: string[] = [];
  if (opts.close && job.subject) {
    const closed = await runCapability(c, "register-set", { id: job.subject, state: "closed" }, { allow: ["register:write"], origin: `apply:job-${id}` });
    const agent = c.store.agent(job.agent_id);
    notes.push(closed.status === "done" ? `🎉 ${job.subject} closed: fixed by ${agent ? `${agent.emoji} ${agent.name}` : `job ${id}`}, applied by ${opts.by}` : `could not close ${job.subject}: ${closed.summary}`);
  }
  if (opts.commit) {
    const files = [...result.patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1]!, m[2]!]);
    if (opts.close && job.subject) files.push(...(await registerSources(c.root)));
    Bun.spawnSync(["git", "add", "--", ...new Set(files)], { cwd: c.root });
    const itemWhat = /^Register item \S+ \([^)]*\): (.*)$/m.exec(job.goal)?.[1];
    const title = job.subject ? `${job.subject}: ${(itemWhat ?? job.goal.split("\n")[0]!).slice(0, 64)}` : `needle job ${id}: ${job.goal.split("\n")[0]!.slice(0, 56)}`;
    const agent = c.store.agent(job.agent_id);
    const message = `${title}\n\n${result.summary ?? ""}\n\nneedle job ${id} · agent ${job.pilot}${agent ? ` · ${agent.emoji} ${agent.name}` : ""} · gates ${result.gates.map((g) => `${g.name} ${g.status}`).join(", ")}\n`;
    const commit = Bun.spawnSync(["git", "commit", "-q", "-F", "-"], { cwd: c.root, stdin: new TextEncoder().encode(message), stderr: "pipe" });
    if (commit.exitCode !== 0) throw new Error(`applied, but commit failed: ${commit.stderr.toString().trim()}`);
    notes.push(`committed ${Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: c.root }).stdout.toString().trim()}`);
  }
  c.store.updateJob(id, { summary: `applied by ${opts.by}${notes.length ? ` (${notes.join(", ")})` : ""}: ${result.stat.split("\n").at(-1)?.trim()}` });
  return [result.stat, ...notes].join("\n");
}

export function rejectAgentPatch(c: Coordinator, id: number, opts: { by: string; reason: string }) {
  const result = agentResult(c, id);
  if (!result) throw new Error(`job ${id} has no result to reject`);
  c.store.trace(id, opts.by, "reject", opts.reason);
  c.store.updateJob(id, { summary: `rejected by ${opts.by}: ${opts.reason}` });
  if (c.store.job(id)!.subject) c.store.postMessage(`job ${id} rejected: ${opts.reason}`, opts.by, `job:${id}`);
}

/**
 * Clears failed, cancelled or rejected agent attempts so the plan offers their items to agents again (NS-184):
 * the named items, or with none named every item whose newest attempt failed. Returns what was cleared.
 */
export function clearAttempts(c: Coordinator, items: string[], opts: { by: string; reason?: string }): { item: string; job: number }[] {
  const work = c.store.workBySubject();
  const ids = items.length ? items : [...work.keys()];
  const cleared: { item: string; job: number }[] = [];
  for (const item of ids) {
    const w = work.get(item);
    if (!w || (w.status !== "failed" && w.status !== "cancelled" && w.status !== "rejected")) {
      if (items.length) throw new Error(`${item} has no failed attempt to clear${w ? ` (job ${w.job} is ${w.status})` : ""}`);
      continue;
    }
    c.store.trace(w.job, opts.by, "clear", opts.reason ?? "attempt cleared: not held against the item");
    cleared.push({ item, job: w.job });
  }
  return cleared;
}

async function registerSources(root: string): Promise<string[]> {
  try {
    return (await readHaystackConfig(root)).register?.sources ?? [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Long-horizon context: observe the register without job noise, plan, steer.

/** Runs a read-only capability as an observation: a receipt, but no job. */
export async function observe(c: Coordinator, capability: string, inputs: Record<string, string> = {}): Promise<Receipt> {
  const runner = await connect(c, "local");
  try {
    c.store.sawRunner(runner.hello);
    const ad = runner.hello.capabilities.find((x) => x.name === capability);
    if (!ad) throw new Error(`${runner.hello.runner} does not advertise ${capability}`);
    if (permitted(ad.permissions, READ_ONLY).length) throw new Error(`${capability} is not read-only; observe only runs read-only capabilities`);
    const run = runId();
    const receipt = await runner.run({ id: `req-${run}`, run, capability, inputs });
    c.store.recordReceipt({ ...receipt, origin: "observation" }, null);
    return receipt;
  } finally {
    await runner.close();
  }
}

/** Several read-only observations over one runner connection. */
export async function observeMany(c: Coordinator, wanted: { capability: string; inputs?: Record<string, string> }[]): Promise<Record<string, Receipt>> {
  const runner = await connect(c, "local");
  try {
    c.store.sawRunner(runner.hello);
    const out: Record<string, Receipt> = {};
    for (const w of wanted) {
      const ad = runner.hello.capabilities.find((x) => x.name === w.capability);
      if (!ad || permitted(ad.permissions, READ_ONLY).length) throw new Error(`${w.capability} is not a read-only capability here`);
      const run = runId();
      const receipt = await runner.run({ id: `req-${run}`, run, capability: w.capability, inputs: w.inputs ?? {} });
      c.store.recordReceipt({ ...receipt, origin: "observation" }, null);
      out[w.capability] = receipt;
    }
    return out;
  } finally {
    await runner.close();
  }
}

export async function currentPlan(c: Coordinator) {
  const receipt = await observe(c, "register");
  const outputs = receipt.outputs as { items?: PlanItem[]; faults?: string[]; sprint?: { id: string; ids: string[] } };
  const items = outputs.items ?? [];
  const sprint = outputs.sprint ? { id: outputs.sprint.id, ids: new Set(outputs.sprint.ids) } : undefined;
  return { items, faults: outputs.faults ?? [], plan: plan(items, c.store.workBySubject(), readNominations(c.root), sprint), observed_at: receipt.finished_at };
}

export async function dispatchItem(c: Coordinator, id: string, opts: { agent: string; origin: string }): Promise<Job> {
  const { items, plan: p } = await currentPlan(c);
  const item = items.find((i) => i.id === id);
  if (!item) throw new Error(`no register item ${id}`);
  const busy = p.inProgress.find((x) => x.item.id === id);
  if (busy) throw new Error(`${id} already has job ${busy.work.job} (${busy.work.awaitingReview ? "awaiting review" : busy.work.status})`);
  // Pointers are a best-effort hint (NS-103); a repository that cannot be read still gets its brief.
  const atlasSource = await readHaystackConfig(c.root).then((h) => h.atlas?.source).catch(() => undefined);
  const hints = await gatherPointers(c.root, atlasSource, item).then(renderPointers).catch(() => "");
  // A person's rejection reaches the next attempt verbatim (NS-203).
  const rejected = c.store.rejectionsOf(id).map((r) => `A person (${r.actor}) rejected the patch from job ${r.job}: ${r.body}`);
  return dispatchAgent(c, brief(items, id, [...rejected, hints].filter(Boolean).join("\n")), { ...opts, subject: id });
}

export interface SteerPolicy {
  /** Only items of this facet: defects, features or debt. */
  focus?: Facet;
  agent: string;
  maxInFlight?: number;
  maxReview?: number;
  dryRun?: boolean;
}

/**
 * One steering step: if there is room, dispatch the next best agent-owned item.
 * Backpressure: never more than maxInFlight agents working, and never more
 * than maxReview patches waiting for a person. Human-owned items are only ever
 * surfaced, never dispatched.
 */
export async function steer(c: Coordinator, policy: SteerPolicy): Promise<{ dispatched?: Job; held?: string; candidate?: string }> {
  const maxInFlight = policy.maxInFlight ?? 1;
  const maxReview = policy.maxReview ?? 2;
  const working = c.store.jobs(200).filter((j) => j.kind === "agent" && (j.status === "queued" || j.status === "running"));
  const review = c.store.awaitingReview();
  if (working.length >= maxInFlight) return { held: `${working.length} agent job(s) already working (limit ${maxInFlight})` };
  if (review.length >= maxReview) return { held: `${review.length} patch(es) awaiting review (limit ${maxReview}): ${review.map((j) => `job ${j.id}`).join(", ")}` };
  const { plan: p, faults } = await currentPlan(c);
  if (faults.length) return { held: `the register has ${faults.length} fault(s); fix them before steering (hs verify)` };
  // A focus keeps one facet of the register: defects, features or debt (haystack/health.ts).
  const focused = policy.focus ? p.next.filter((x) => facetOf(x.item as Parameters<typeof facetOf>[0]) === policy.focus) : p.next;
  const pick = focused.find((x) => x.for === "agent");
  if (!pick) return { held: `no agent-owned ${policy.focus ? `${policy.focus} item` : "item"} is ready; the next steps need a person`, candidate: focused[0]?.item.id };
  if (policy.dryRun) return { candidate: pick.item.id };
  const job = await dispatchItem(c, pick.item.id, { agent: policy.agent, origin: "steer" });
  c.store.trace(job.id, "steer", "steer", `next best: ${pick.item.id} (score ${pick.score}; ${pick.reasons.join("; ")})`);
  return { dispatched: job, candidate: pick.item.id };
}
