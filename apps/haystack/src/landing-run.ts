// `hs landing run` (NS-363): works the landing queue (NS-362) one entry at a time, as the only runner for its trunk.
//
// - One runner per trunk: a lease taken with the NS-423 lock, under the main checkout, so every worktree contends for
//   the same one. A second runner is refused and told who holds it.
// - Before each entry, the trunk's status is read from a declared support task (`[land] trunk_status = "NAME"`: exit 0
//   is green, exit 1 is red, anything else, or a task that cannot run, is unknown). Red stops the queue, except for
//   entries tagged `mend`. No task declared: the run proceeds and says the status is unknown; green is never invented.
// - Each entry lands by the repository's own support task (`[land] queue_support = "NAME"`, given the ref names as
//   "$@") or, by default, hs land. Execution is only ever one of those two: nothing here runs a command it was handed.
// - A gate (or support) failure fails that entry, with its reason, and the run continues. A landing after which trunk
//   reads red moves the entry to remote-red and stops the run; a person resumes it once trunk is mended.
// - Local-only landings recover from ancestry or receipts. Publishing uses the saved candidate and upstream ref,
//   and reconciles that ref before retrying. An entry without durable publication evidence stops for inspection.
// - CI (NS-558): with `[land] ci_status = "NAME"` (a support task given a sha: exit 0 the run for that sha is green, 1 red,
//   2 still running or not started, anything else unknown) the run waits, bounded by `ci_timeout`, for CI on trunk's head
//   before it gates an entry, and stops on red (3) unless the entry is a mend. With publish = "push" it then watches CI for
//   the exact published sha: green lands the entry, red is remote-red and stops (4), and a timeout leaves the entry
//   waiting-for-ci (6), which the next run picks up. Waits sleep through RunOptions.sleep, so tests never do.
// Every move is an appended transition (NS-362); a dry run reads and plans and writes nothing.

import { entering } from "./observation.ts";
import { dirname } from "node:path";
import type { RunContext } from "./execute.ts";
import { execute, queueWords, whyFailed } from "./execute.ts";
import { landPublishProblem } from "../../../packages/protocol/src/index.ts";
import { resolve } from "./capabilities.ts";
import { commonDir, readLanes, removeLane } from "./lanes.ts";
import { land } from "./land.ts";
import { findChange } from "./land-batch.ts";
import { leftOut, trunkFailure, whyNothing, type Landing } from "./landing-record.ts";
import { landingHistory } from "./landing-history.ts";
import { age, enqueue, mergePhases, readQueue, resolveRef, superseded, transition, type Phases, type Publication, type QueueItem } from "./landing-queue.ts";
import { lockPath, withLock } from "./lock.ts";
import { existsSync, readFileSync } from "node:fs";
import { gitOk, gitText } from "./git.ts";
import { REMOTE_MS } from "./history.ts";

export type TrunkState = "green" | "red" | "unknown";
export interface TrunkStatus {
  state: TrunkState;
  /** Runs that failed since the last landing, as the task names them (NS-690). */
  failed?: string[];
  /** True when a trunk_status task is declared; false means nothing was asked, not that it is green. */
  declared: boolean;
  why: string;
}

export interface Step {
  id: string;
  outcome: "landed" | "already-landed" | "waiting-for-ci" | "failed" | "remote-red" | "unpublished" | "skipped" | "would-land";
  why: string;
}

export interface RunReport {
  trunk: string;
  apply: boolean;
  /** drained: nothing left to run. idle: --watch saw no new entry for the window. stopped: red trunk, remote-red or unpublished entry. refused: another runner holds the lease. */
  status: "drained" | "idle" | "stopped" | "refused";
  stopped?: string;
  /** The exit code: 0 drained or idle; 1 a failure, a refusal or an unpublished entry; 3 trunk red before; 4 pushed or landed and trunk red; 6 CI still running at the timeout (the entry waits, resumable; 5 a landing the reverts guard refused, NS-559, as in Kyrie's land.sh: that entry fails, the run goes on). */
  code?: number;
  steps: Step[];
  notes: string[];
}

export interface RunOptions {
  apply?: boolean;
  watch?: boolean;
  /** --watch: how long with nothing to do before the run ends. */
  idleMs?: number;
  pollMs?: number;
  /** How the CI waits pass time and read it; tests inject both. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  say?: (line: string) => void;
  /** NS-618: also say what is merely unset (no [land] trunk_status declared). */
  verbose?: boolean;
}

const quiet = () => {};

/**
 * The runs a trunk_status task names as failed (NS-690): its lines that begin `failed run: `. A task that exits 0 may still
 * print them, for a run that failed since the last landing and passed when it ran again: green now, and worth a look.
 */
export const failedRuns = (lines: unknown): string[] => (Array.isArray(lines) ? lines : []).flatMap((l) => /^failed run: (.+)$/.exec(String(l).trim())?.[1] ?? []);

/** Trunk's status, asked of the declared support task. Never green by default. */
export async function trunkStatus(ctx: RunContext): Promise<TrunkStatus> {
  const name = ctx.config.land?.trunk_status;
  if (!name) return { state: "unknown", declared: false, why: "no [land] trunk_status declared" };
  const r = await execute(ctx, { run: `run-ts-${Date.now().toString(36)}`, capability: `repo:${name}`, args: [], origin: "direct" }, quiet);
  const runs = failedRuns((r.outputs as { tail?: unknown }).tail);
  const failed = runs.length ? { failed: runs } : {};
  if (r.status === "passed") return { state: "green", declared: true, why: `repo:${name} passed`, ...failed };
  const detail = whyFailed(r.outputs);
  if (r.status === "failed" && r.exit_code === 1) return { state: "red", declared: true, why: `repo:${name} says red${detail ? `: ${detail}` : ""}`, ...failed };
  return { state: "unknown", declared: true, why: `repo:${name} could not say (${r.status}${r.exit_code != null ? `, exit ${r.exit_code}` : ""})${detail ? `: ${detail}` : ""}` };
}

export interface CiStatus {
  state: "green" | "red" | "pending" | "unknown";
  why: string;
}

/** CI for one sha, asked of the declared `[land] ci_status` task, given the sha as "$1". */
export async function ciStatus(ctx: RunContext, sha: string): Promise<CiStatus> {
  const name = ctx.config.land?.ci_status;
  if (!name) return { state: "unknown", why: "no [land] ci_status declared" };
  const r = await execute(ctx, queueWords({ run: `run-ci-${Date.now().toString(36)}`, capability: `repo:${name}`, args: [sha], origin: "direct" }), quiet);
  const detail = whyFailed(r.outputs);
  if (r.status === "passed") return { state: "green", why: `repo:${name} says CI is green on ${sha.slice(0, 8)}` };
  if (r.status === "failed" && r.exit_code === 1) return { state: "red", why: `repo:${name} says CI is red on ${sha.slice(0, 8)}${detail ? `: ${detail}` : ""}` };
  if (r.status === "failed" && r.exit_code === 2) return { state: "pending", why: `CI on ${sha.slice(0, 8)} is still running` };
  return { state: "unknown", why: `repo:${name} could not say for ${sha.slice(0, 8)} (${r.status}${r.exit_code != null ? `, exit ${r.exit_code}` : ""})${detail ? `: ${detail}` : ""}` };
}

/** `[land] ci_poll` and `ci_timeout`, in seconds, as milliseconds. */
export const ciTimes = (land: RunContext["config"]["land"]) => ({ pollMs: (land?.ci_poll ?? 15) * 1000, timeoutMs: (land?.ci_timeout ?? 1800) * 1000 });

const trunkSha = (root: string, trunk: string) => gitText(root, "rev-parse", "--verify", "--quiet", `${trunk}^{commit}`);
const isAncestor = (root: string, sha: string, ref: string) => gitOk(root, "merge-base", "--is-ancestor", sha, ref);
const refExists = (root: string, ref: string) => gitOk(root, "rev-parse", "--verify", "--quiet", ref);

/** Why an entry's commits are already on trunk, if they are: each is an ancestor of trunk (here or its remote), or was stacked by a landed hs land. */
export async function evidenceOf(root: string, item: QueueItem): Promise<string | undefined> {
  const refs = [item.trunk, `refs/remotes/origin/${item.trunk}`].filter((r) => refExists(root, r));
  const stacked = new Set<string>();
  for (const l of await landingHistory(root, new Date(0))) if (l.status === "landed") for (const c of l.changes) if (c.status === "stacked" && c.tip) stacked.add(c.tip);
  const how = item.refs.map((r) => (refs.some((t) => isAncestor(root, r.sha, t)) ? "on trunk" : stacked.has(r.sha) ? "stacked by a landed receipt" : undefined));
  return how.every(Boolean) ? [...new Set(how)].join(", ") : undefined;
}

export const leaseHome = (root: string) => dirname(commonDir(root));
export const leaseName = (trunk: string) => `landing-run-${trunk.replace(/[^A-Za-z0-9._-]/g, "_")}`;

function holder(root: string, trunk: string): string {
  try {
    const p = lockPath(leaseHome(root), leaseName(trunk));
    if (!existsSync(p)) return "another runner";
    const h = JSON.parse(readFileSync(p, "utf8")) as { pid?: number; at?: number };
    return `pid ${h.pid ?? "?"}${h.at ? `, since ${age(new Date(h.at).toISOString(), new Date())} ago` : ""}`;
  } catch {
    return "another runner";
  }
}

const gitOutput = gitText;

function destination(root: string, trunk: string) {
  const remote = gitOutput(root, "config", "--get", `branch.${trunk}.remote`);
  const ref = gitOutput(root, "config", "--get", `branch.${trunk}.merge`);
  const url = remote && gitOutput(root, "remote", "get-url", "--push", "--all", "--", remote);
  if (!remote || !ref?.startsWith("refs/heads/") || !url || url.includes("\n")) return;
  const endpoint = new Bun.CryptoHasher("sha256").update(url).digest("hex");
  return { remote, ref, endpoint, url };
}

/** Why trunk has no single upstream to publish to, with the fix; undefined when it has one (NS-600). */
function noDestination(root: string, trunk: string): string | undefined {
  if (destination(root, trunk)) return;
  const remote = gitOutput(root, "config", "--get", `branch.${trunk}.remote`);
  const remotes = (gitOutput(root, "remote") ?? "").split("\n").filter(Boolean);
  if (!remote) {
    const r = remotes.includes("origin") ? "origin" : remotes[0];
    return r
      ? `needs ${trunk} to track a remote branch, and it tracks none: git branch --set-upstream-to=${r}/${trunk} ${trunk} (or push once with git push -u ${r} ${trunk})`
      : `needs a remote to push to, and this repository has none: git remote add origin URL, then git push -u origin ${trunk}`;
  }
  return `needs ${trunk}'s upstream (${remote}) to be a branch with one push URL: check git config branch.${trunk}.merge and git remote get-url --push --all ${remote}`;
}

function publish(root: string, trunk: string, saved: Publication): { sha: string } | { failed: string } {
  const upstream = destination(root, trunk);
  if (!upstream || upstream.remote !== saved.remote || upstream.ref !== saved.ref || upstream.endpoint !== saved.endpoint)
    return { failed: "the saved upstream changed or is unavailable; restore it before resuming" };

  const asked = Bun.spawnSync(["git", "ls-remote", "--refs", "--", upstream.url, saved.ref], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: REMOTE_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (asked.exitedDueToTimeout) return { failed: `${saved.remote} did not answer in ${REMOTE_MS / 1000} s; nothing was pushed` };
  const prior = asked.exitCode === 0 ? asked.stdout.toString().trim() : undefined;
  if (prior === `${saved.candidate}\t${saved.ref}`) return { sha: saved.candidate };
  if (prior === undefined) return { failed: `could not read ${saved.remote}/${saved.ref}` };
  if (prior !== `${saved.base}\t${saved.ref}`)
    return { failed: `${saved.remote}/${saved.ref} moved from the judged base ${saved.base.slice(0, 8)}; inspect and re-gate before publishing` };
  if (!isAncestor(root, saved.candidate, `refs/heads/${trunk}`))
    return { failed: "local trunk no longer contains the judged candidate" };
  const r = Bun.spawnSync(["git", "push", "--", saved.remote, `${saved.candidate}:${saved.ref}`], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 600_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }); // its hooks may run a suite
  if (r.exitedDueToTimeout) return { failed: `git push to ${saved.remote}/${saved.ref} did not finish in 10 minutes; look at the remote before resuming` };
  if (r.exitCode !== 0) return { failed: `git push to ${saved.remote}/${saved.ref} failed: ${r.stderr.toString().trim().split("\n").slice(-2).join(" ").slice(0, 300)}` };
  return { sha: saved.candidate };
}

/** `[land] tidy = true`: remove each lane of a landed entry (only those in `landed`, when given: a left-out member keeps its lane and branch) as `hs lane remove --delete-branch` would; what it cannot take safely is kept and said. */
export async function tidy(root: string, item: QueueItem, landed?: string[]): Promise<string[]> {
  const said: string[] = [];
  const lanes = await readLanes(root);
  for (const r of item.refs) {
    if (r.kind !== "lane") continue;
    const lane = lanes.find((l) => l.id === r.name || l.item === r.name);
    if (!lane) continue;
    // NS-503: a batch member the landing left out (culprit, conflict, deferred) is not landed work: its lane and branch stay.
    if (landed && !landed.includes(lane.id) && !landed.includes(r.name)) continue;
    try {
      await removeLane(root, lane.id, { deleteBranch: true, tidying: true, trunk: item.trunk === "HEAD" ? undefined : item.trunk });
      said.push(`tidied lane ${lane.id}`);
    } catch (e) {
      said.push(`kept lane ${lane.id}: ${(e as Error).message.split("\n")[0]!.slice(0, 200)}`);
    }
  }
  return said;
}

/** One entry's landing, through the declared support task or hs land: why it failed, or what landed (NS-493: and which members were left out, and why). */
interface Executed {
  failed?: string;
  /** NS-601: what to do about a failure that is not any branch's. */
  next?: string;
  landed?: string[];
  landing?: Landing;
  leftOut?: { name: string; why: string }[];
  /** NS-612: the time the landing's phases took, when it gated. */
  phases?: Phases;
  /** NS-559: the landing was refused by the reverts guard (the run's exit code is then 5). */
  reverts?: boolean;
}
async function execution(ctx: RunContext, item: QueueItem): Promise<Executed> {
  const { root } = ctx;
  for (const r of item.refs) {
    const now = await resolveRef(root, r.name).catch((e) => e as Error);
    if (now instanceof Error) return { failed: now.message };
    if (now.sha !== r.sha) return { failed: `${r.name} moved since it was enqueued (${r.sha.slice(0, 8)} → ${now.sha.slice(0, 8)}); enqueue it again` };
  }
  const names = item.refs.map((r) => r.name);
  const support = ctx.config.land?.queue_support;
  if (support) {
    const r = await execute(ctx, queueWords({ run: `run-lq-${Date.now().toString(36)}`, capability: `repo:${support}`, args: names, origin: "direct" }), quiet);
    return r.status === "passed" ? {} : { failed: `repo:${support} ${r.status}${r.exit_code != null ? ` (exit ${r.exit_code})` : ""}${whyFailed(r.outputs) ? `: ${whyFailed(r.outputs)}` : ""}` };
  }
  for (const n of names) if (!(await findChange(root, n))) return { failed: `${n} is not a lane or a local branch, which hs land needs (declare [land] queue_support to land other refs)` };
  try {
    const l = await land(ctx, names, { into: item.trunk === "HEAD" ? undefined : item.trunk, acceptConfig: !!item.acceptConfig, acceptReason: item.acceptConfig?.reason, allowReverts: item.allowReverts?.reason });
    const phases: Phases | undefined = l.timing ? l.timing : undefined;
    const lost = (e: Executed): Executed => (phases ? { ...e, phases } : e);
    if (l.status === "landed") {
      const out = leftOut(l);
      return { phases, landing: l, landed: l.changes.filter((c) => c.status === "stacked").map((c) => c.lane ?? c.name), ...(out.length ? { leftOut: out } : {}) };
    }
    if (l.status === "reverts-refused") return lost({ reverts: true, failed: `hs land: refused by the reverts guard: it deletes ${l.reverts?.files.length ?? 0} file(s) ${l.trunk} touched in the last ${l.reverts?.days} days (${(l.reverts?.files ?? []).slice(0, 5).join(", ")}); a person names it: hs landing enqueue ${names.join(",")} --allow-reverts WHY --apply (exit 5)`.slice(0, 600) });
    const tf = trunkFailure(l);
    if (tf) return lost({ failed: tf.why.slice(0, 900), next: tf.next });
    const gate = l.gate && !l.gate.passed ? `; gate ${l.gate.name}: ${[...l.gate.failures.filter((f) => f.includes("(fail)")), ...l.gate.failures.filter((f) => !f.includes("(fail)"))].slice(0, 2).join(" · ")}` : "";
    const why = l.status === "nothing-to-land" ? whyNothing(l) : "";
    return lost({ failed: `hs land: ${l.status}${l.failure ? ` (${l.failure})` : ""}${gate}${why ? `: ${why}` : ""}`.slice(0, why ? 900 : 400) });
  } catch (e) {
    return { failed: `hs land: ${(e as Error).message}`.slice(0, 400) };
  }
}

/** Works the queue under the trunk's lease. */
export async function runQueue(ctx: RunContext, trunk: string, opts: RunOptions = {}): Promise<RunReport> {
  ctx = entering(ctx); // a landing runs its gate (NS-614)
  const { root } = ctx;
  const say = opts.say ?? quiet;
  const apply = !!opts.apply;
  const bad = landPublishProblem(ctx.config.land);
  if (bad) throw new Error(bad);
  const publishing = ctx.config.land?.publish === "push";
  const tidying = ctx.config.land?.tidy === true;
  const ciDeclared = !!ctx.config.land?.ci_status;
  const watchingCi = ciDeclared && publishing;
  const { pollMs: ciPollMs, timeoutMs: ciTimeoutMs } = ciTimes(ctx.config.land);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const clock = opts.now ?? Date.now;
  for (const k of ["trunk_status", "queue_support", "ci_status"] as const) {
    const n = ctx.config.land?.[k];
    if (n && !resolve(ctx.config, `repo:${n}`)) throw new Error(`[land] ${k} = "${n}" names no [support.${n}] task`);
  }
  const report: RunReport = { trunk, apply, status: "drained", steps: [], notes: [] };
  const body = async () => {
    const idleMs = opts.idleMs ?? 30_000;
    const pollMs = opts.pollMs ?? Math.max(5, Math.min(1000, Math.floor(idleMs / 4)));
    let lastWork = Date.now();
    // NS-612: phase times measured since the last transition ride on the next one (reset when an entry starts).
    let pending: Phases | undefined;
    const addPhase = (p: Phases) => void (pending = mergePhases(pending, p));
    const timeIt = async <T>(phase: "publishMs" | "ciMs", fn: () => Promise<T> | T): Promise<T> => {
      const t0 = performance.now();
      try {
        return await fn();
      } finally {
        addPhase({ [phase]: Math.round(performance.now() - t0) });
      }
    };
    const take = () => {
      const p = pending;
      pending = undefined;
      return p ? { phases: p } : {};
    };
    const move = (id: string, to: Parameters<typeof transition>[2], reason: string, trunkSha?: string) => apply && transition(root, id, to, { reason, apply: true, ...(trunkSha ? { trunkSha } : {}), ...take() });
    const note = (n: string) => report.notes.includes(n) || report.notes.push(n);
    const thenDo = [publishing && `push ${trunk} to its upstream`, watchingCi && "watch CI for the pushed sha", tidying && "tidy the lane if it is clean"].filter(Boolean).join(", ");
    const via = ctx.config.land?.queue_support ? `repo:${ctx.config.land.queue_support}` : "hs land";
    /** NS-558: poll CI for one sha until it is green or red, or `budgetMs` passes. Says once that it is waiting. */
    const waitCi = (sha: string, budgetMs: number, unknownWaits: boolean, label: string) => timeIt("ciMs", () => pollCi(sha, budgetMs, unknownWaits, label));
    const pollCi = async (sha: string, budgetMs: number, unknownWaits: boolean, label: string): Promise<{ state: "green" | "red" | "unknown" | "timeout"; why: string }> => {
      const start = clock();
      let told = false;
      for (;;) {
        const s = await ciStatus(ctx, sha);
        if (s.state === "green" || s.state === "red" || (s.state === "unknown" && !unknownWaits)) return s as { state: "green" | "red" | "unknown"; why: string };
        if (!told) {
          say(`waiting for CI on ${label}@${sha.slice(0, 8)} (${s.state === "pending" ? "still running" : "no answer yet"}; checking every ${ciPollMs / 1000}s, up to ${ciTimeoutMs / 1000}s)`);
          told = true;
        }
        if (clock() - start + ciPollMs > budgetMs) return { state: "timeout", why: `${s.why}; gave up after ${Math.round((clock() - start) / 1000)}s` };
        await sleep(ciPollMs);
      }
    };
    /** Walk an entry to waiting-for-ci from wherever it is (each step an allowed transition). */
    const toWaiting = (item: QueueItem) => {
      const state = readQueue(root).items.find((i) => i.id === item.id)?.state ?? item.state;
      const path = ["queued", "gating", "landing", "waiting-for-ci"] as const;
      for (const to of path.slice(path.indexOf(state as (typeof path)[number]) + 1)) move(item.id, to, to === "waiting-for-ci" ? "published; watching CI for the pushed sha" : "resumed from evidence");
    };
    /** After publishing: watch CI for the exact sha. Returns true when the run must stop (red, or timed out and left waiting-for-ci). */
    const watchPublished = async (item: QueueItem, sha: string, said: string[]): Promise<boolean> => {
      toWaiting(item);
      const w = await waitCi(sha, ciTimeoutMs, true, item.trunk);
      if (w.state === "green") {
        said.push(`CI green on ${sha.slice(0, 8)}`);
        return false;
      }
      const red = w.state === "red";
      const why = red ? `pushed ${sha.slice(0, 8)} and CI is red: ${w.why}` : `waiting for CI on pushed ${sha.slice(0, 8)}: ${w.why}; run hs landing run --apply again to keep watching`;
      if (red) move(item.id, "remote-red", why);
      report.steps.push({ id: item.id, outcome: red ? "remote-red" : "waiting-for-ci", why });
      say(`${item.id}  ${why}`);
      report.status = "stopped";
      report.code = red ? 4 : 6;
      report.stopped = `${item.id}: ${why}${red ? `; mend trunk, then hs landing resume ${item.id} --apply` : ""}`;
      return true;
    };
    /** After a landing: publish, then tidy (a CI watch holds the tidy back until CI is green). Returns the words for the landed transition, or why the publish failed. */
    const finish = async (item: QueueItem, landed?: string[], publication?: Publication, hold = false): Promise<{ said: string[] } | { failed: string }> => {
      const said: string[] = [];
      if (publishing) {
        if (!publication) return { failed: "no saved judged candidate and destination; inspect local and remote trunk before publishing" };
        const p = await timeIt("publishMs", () => publish(root, item.trunk, publication));
        if ("failed" in p) return { failed: p.failed };
        said.push(`published ${p.sha.slice(0, 8)}`);
      }
      if (tidying && !hold) said.push(...(await tidy(root, item, landed)));
      return { said };
    };
    const unpublish = (item: QueueItem, failed: string) => {
      const why = `landed, not published: ${failed}; resolve it, then hs landing resume ${item.id} --apply`;
      move(item.id, "unpublished", why);
      report.steps.push({ id: item.id, outcome: "unpublished", why });
      say(`${item.id}  ${why}`);
      report.status = "stopped";
      report.stopped = `${item.id}: ${why}`;
    };
    const requeueLeftOut = async (item: QueueItem, out: NonNullable<Executed["leftOut"]>, at?: string): Promise<string> => {
      if (!out.length) return "";
      const names = out.map((o) => o.name);
      const reason = `left out of ${item.id}: ${out.map((o) => `${o.name}: ${o.why}`).join("; ")}`;
      const existing = readQueue(root).items.find((entry) => entry.reason === reason);
      const entries = existing ? [existing] : (await enqueue(root, names, {
        batch: true, tags: item.tags, trunk: item.trunk, reason, apply: true,
        ...(item.acceptConfig ? { acceptConfig: item.acceptConfig.reason } : {}),
        ...(item.needsCi ? { needsCi: true } : {}), ...(item.allowReverts ? { allowReverts: item.allowReverts.reason } : {}),
      })).entries;
      const failedAt = at ? `trunk ${item.trunk}@${at.slice(0, 8)}` : item.trunk;
      for (const e of entries) {
        if ("state" in e && e.state !== "queued") continue;
        move(e.id, "failed", `${reason}; failed at ${e.refs.map((r) => `${r.name}@${r.sha.slice(0, 8)}`).join(", ")} on ${failedAt}; not gated again until the lane or trunk changes, or hs landing resume ${e.id} --apply`, at);
      }
      return `${entries.map((e) => e.id).join(", ")} kept as failed for the left-out ${names.join(", ")}`;
    };
    for (;;) {
      const q = readQueue(root);
      const unpub = q.items.find((i) => i.trunk === trunk && i.state === "unpublished");
      if (unpub) {
        report.status = "stopped";
        report.stopped = `${unpub.id} is landed but not published (${unpub.why ?? "no reason"}); resolve it, then hs landing resume ${unpub.id} --apply`;
        return;
      }
      const redEntry = q.items.find((i) => i.trunk === trunk && i.state === "remote-red");
      if (redEntry) {
        report.status = "stopped";
        report.code = 4;
        report.stopped = `${redEntry.id} is remote-red (${redEntry.why ?? "no reason"}); mend trunk, then hs landing resume ${redEntry.id} --apply`;
        return;
      }
      // NS-566: a left-out lane failed at a sha against a trunk; it is gated again only when its lane or trunk has moved since (or a person resumes it).
      if (apply) {
        let changed = false;
        for (const item of q.items) {
          const failedAt = item.state === "failed" && item.trunk === trunk ? item.history[item.history.length - 1]?.trunkSha : undefined;
          if (!failedAt || superseded(q, item)) continue;
          const now = await Promise.all(item.refs.map((r) => resolveRef(root, r.name).catch(() => undefined)));
          if (now.some((n, i) => n && n.sha !== item.refs[i]!.sha)) {
            const e = await enqueue(root, item.refs.map((r) => r.name), { batch: item.batch, tags: item.tags, trunk: item.trunk, reason: `${item.refs.map((r) => r.name).join(", ")} moved since ${item.id} failed`, ...(item.acceptConfig ? { acceptConfig: item.acceptConfig.reason } : {}), ...(item.needsCi ? { needsCi: true } : {}), ...(item.allowReverts ? { allowReverts: item.allowReverts.reason } : {}), apply: true });
            say(`${item.id}  its lane moved since it failed; queued again as ${e.entries.map((x) => x.id).join(", ")}`);
            changed = true;
          } else if (trunkSha(root, item.trunk) !== failedAt) {
            move(item.id, "queued", `trunk moved since it failed (${failedAt.slice(0, 8)} → ${trunkSha(root, item.trunk)?.slice(0, 8)}); gated again`);
            say(`${item.id}  trunk moved since it failed; gating again`);
            changed = true;
          }
        }
        if (changed) continue;
      }
      const todo = q.items.filter((i) => i.trunk === trunk && ["queued", "gating", "landing", "waiting-for-ci"].includes(i.state));
      let worked = false;
      let waitingOnRed = false;
      for (const item of todo) {
        pending = undefined;
        const publication = item.history.findLast((step) => step.publication)?.publication;
        const ev = publication ? "saved judged candidate" : await evidenceOf(root, item);
        if (ev) {
          if (item.state === "queued") move(item.id, "gating", "resumed from evidence");
          let more = "";
          if ((publishing || publication) && !apply) {
            report.steps.push({ id: item.id, outcome: "skipped", why: "publication needs reconciliation; use --apply" });
            continue;
          }
          if (publication && !publishing) return void unpublish(item, "restore publish = push to reconcile the saved candidate");
          if (publishing && apply) {
            await requeueLeftOut(item, publication?.leftOut ?? [], publication?.candidate);
            const f = await finish(item, publication?.landed, publication, watchingCi);
            if ("failed" in f) return void unpublish(item, f.failed);
            if (watchingCi && publication) {
              if (await watchPublished(item, publication.candidate, f.said)) return;
              if (tidying) f.said.push(...(await tidy(root, item, publication.landed)));
            }
            more = f.said.length ? `; ${f.said.join("; ")}` : "";
          }
          move(item.id, "landed", `already landed: ${ev}${more}`);
          report.steps.push({ id: item.id, outcome: "already-landed", why: `${ev}${more}` });
          say(`${item.id}  already landed (${ev})${more}`);
          worked = true;
          continue;
        }
        if (item.state !== "queued") {
          // Mid-run with nothing on trunk: gating is safe to retry; past that something may have been published, so a person decides.
          if (item.state === "gating") {
            const base = item.history.at(-1)?.trunkSha;
            if (publishing && (!base || trunkSha(root, item.trunk) !== base))
              return void unpublish(item, "trunk changed during an interrupted gate with no saved candidate");
            move(item.id, "queued", "interrupted while gating; retried");
            if (apply) worked = true;
          } else {
            const why = `interrupted while ${item.state}; nothing of it is on trunk, but it may have been published: check, then hs landing resume`;
            move(item.id, "failed", why);
            report.steps.push({ id: item.id, outcome: "failed", why });
            say(`${item.id}  failed: ${why}`);
            worked = true;
          }
          continue;
        }
        const mend = item.tags.includes("mend");
        // NS-600: publishing needs one upstream to push to; say so before anything lands, never after (a landing that cannot publish is stuck).
        const unreachable = publishing ? noDestination(root, item.trunk) : undefined;
        if (unreachable) {
          report.status = "stopped";
          report.code = 1;
          report.stopped = `${item.id} not started: [land] publish = "push" ${unreachable}; it stays queued, nothing landed`;
          report.steps.push({ id: item.id, outcome: "skipped", why: report.stopped });
          say(report.stopped);
          return;
        }
        // NS-556: an entry that needs CI gates only once each of its refs' shas has a green run of its own.
        if (item.needsCi && !ciDeclared) {
          const why = "needs CI, and [land] ci_status is not declared; it stays queued";
          report.steps.push({ id: item.id, outcome: "skipped", why });
          note(`${item.id}: waits, ${why}`);
          continue;
        }
        if (item.needsCi && apply) {
          let hold: string | undefined;
          let redWhy: string | undefined;
          let timedOut = false;
          for (const r of item.refs) {
            const w = await waitCi(r.sha, ciTimeoutMs, false, r.name);
            if (w.state === "green") continue;
            if (w.state === "red") redWhy = `CI is red on ${r.name}@${r.sha.slice(0, 8)}: ${w.why}`;
            else if (w.state === "timeout") (timedOut = true), (hold = `CI on ${r.name}@${r.sha.slice(0, 8)} did not finish: ${w.why}`);
            else hold = `CI cannot say for ${r.name}@${r.sha.slice(0, 8)}: ${w.why}`;
            break;
          }
          if (redWhy) {
            move(item.id, "failed", `needs CI: ${redWhy}`);
            report.steps.push({ id: item.id, outcome: "failed", why: `needs CI: ${redWhy}` });
            say(`${item.id}  failed: needs CI: ${redWhy}`);
            worked = true;
            continue;
          }
          if (hold) {
            report.steps.push({ id: item.id, outcome: "skipped", why: `needs CI: ${hold}; it stays queued` });
            say(`${item.id}  waits: needs CI: ${hold}`);
            if (timedOut) {
              report.status = "stopped";
              report.code = 6;
              report.stopped = `${item.id} not started: needs CI: ${hold}; it stays queued, run again later`;
              return;
            }
            note(`${item.id}: waits, needs CI: ${hold}`);
            continue;
          }
        }
        // A dry run reads git only: it does not run the status task, which is a command.
        // NS-558: trunk's head may still have CI running; wait for it (bounded), and follow trunk if it moves meanwhile.
        let ci: { state: "green" | "red" | "unknown" | "timeout"; why: string; sha: string } | undefined;
        if (apply && ciDeclared) {
          const began = clock();
          for (;;) {
            const sha = trunkSha(root, item.trunk);
            if (!sha) break;
            const w = await waitCi(sha, Math.max(0, ciTimeoutMs - (clock() - began)), false, item.trunk);
            ci = { ...w, sha };
            if (w.state === "timeout" || trunkSha(root, item.trunk) === sha) break;
            say(`trunk ${item.trunk} moved to ${trunkSha(root, item.trunk)?.slice(0, 8)} while waiting; reading CI again`);
          }
        }
        if (ci?.state === "timeout") {
          report.status = "stopped";
          report.code = 6;
          report.stopped = `${item.id} not started: CI on trunk ${item.trunk}@${ci.sha.slice(0, 8)} did not finish (${ci.why}); it stays queued, run again later`;
          return;
        }
        const before: TrunkStatus | undefined = apply ? await trunkStatus(ctx) : undefined;
        if (ci?.state === "red" && !mend) {
          waitingOnRed = true;
          note(`${item.id}: waits, CI on trunk is red (${ci.why})`);
          continue;
        }
        if (before?.state === "red" && !mend) {
          waitingOnRed = true;
          note(`${item.id}: waits, trunk is red (${before.why})`);
          continue;
        }
        const noted = !apply ? (ctx.config.land?.trunk_status ? `trunk status is read from repo:${ctx.config.land.trunk_status} before it runs` : "trunk status unknown (no [land] trunk_status declared)") : !before!.declared ? "trunk status unknown (no [land] trunk_status declared)" : before!.state === "unknown" ? `trunk status unknown: ${before!.why}` : before!.state === "red" || ci?.state === "red" ? `trunk is red; ${item.id} is a mend` : ci?.state === "unknown" ? `CI status unknown: ${ci.why}` : "";
        // NS-618: an undeclared trunk_status is a setting a new adopter has no reason to know: it is recorded, and said only under --verbose.
        const unset = noted === "trunk status unknown (no [land] trunk_status declared)";
        const aloud = unset && !opts.verbose ? "" : noted;
        if (!apply) {
          report.steps.push({ id: item.id, outcome: "would-land", why: `via ${via}${item.needsCi ? "; needs green CI on its own sha first (read at --apply)" : ""}${aloud ? `; ${aloud}` : ""}${thenDo ? `; then ${thenDo}` : ""}` });
          say(`${item.id}  would land via ${via}`);
          continue;
        }
        // NS-567: the first thing a person sees, before the gate takes its time.
        const tip = trunkSha(root, item.trunk);
        if (before!.declared || opts.verbose) say(`trunk ${item.trunk}${tip ? `@${tip.slice(0, 8)}` : ""}: ${before!.declared ? before!.state : "status unknown"}`);
        say(`landing ${item.id} (${item.refs.length} lane${item.refs.length === 1 ? "" : "s"}: ${item.refs.map((r) => r.name).join(", ")})`);
        if (aloud) say(`${item.id}  ${aloud}; proceeding`);
        for (const f of before!.failed ?? []) say(`CI on ${item.trunk} failed since the last landing: ${f}`);
        const upstream = publishing ? destination(root, item.trunk) : undefined;
        move(item.id, "gating", `run by ${ctx.runner}${noted ? `; ${noted}` : ""}`, tip);
        worked = true;
        const done = await execution(ctx, item);
        const failed = done.failed;
        if (done.phases) addPhase(done.phases);
        if (failed) {
          if (done.reverts) report.code ??= 5;
          move(item.id, "failed", failed);
          report.steps.push({ id: item.id, outcome: "failed", why: failed });
          say(`${item.id}  failed: ${failed}`);
          if (done.next) say(`next: ${done.next}; then hs landing resume ${item.id} --apply`);
          continue;
        }
        const l = done.landing;
        const saved = upstream && l?.judged && l.gate?.passed ? {
          base: l.from, candidate: l.judged, receipt: l.receipt, remote: upstream.remote, ref: upstream.ref,
          endpoint: upstream.endpoint, landed: done.landed ?? [], leftOut: done.leftOut,
        } : undefined;
        transition(root, item.id, "landing", { apply: true, reason: "gate passed", publication: saved, ...take() });
        const out = done.leftOut ?? [];
        const requeued = await requeueLeftOut(item, out, l?.judged);
        // The entry waits for CI while the status is read (a status task may block until CI answers), so a crash then leaves it waiting-for-ci.
        if (ctx.config.land?.trunk_status || watchingCi) move(item.id, "waiting-for-ci", "landed; reading trunk status");
        const after = await trunkStatus(ctx);
        if (after.state === "red" && before!.state !== "red") {
          const why = `trunk reads red after this landed: ${after.why}`;
          move(item.id, "remote-red", why);
          report.steps.push({ id: item.id, outcome: "remote-red", why });
          say(`${item.id}  ${why}`);
          report.status = "stopped";
          report.code = 4;
          report.stopped = `${item.id}: ${why}; mend trunk, then hs landing resume ${item.id} --apply`;
          return;
        }
        // NS-493: a batch that landed without every member did not land plainly: say who landed and who did not, and keep the left-out lanes queued as an entry of their own.
        const outWords = out.length ? `${done.landed?.join(", ") || "none"} landed; LEFT OUT ${out.map((o) => `${o.name} (${o.why})`).join(", ")}` : "";
        // NS-590: without [land] publish, landed means on the local trunk only: say so, and what pushes. An undeclared trunk status is left out (the line before the run already says it).
        const local = publishing ? "" : `on local ${item.trunk} only, not pushed ([land] publish = "push" pushes)`;
        const status = after.state === "green" ? "trunk green" : after.declared ? `trunk ${after.state}${before!.state === "red" ? " (still, after a mend)" : ""}: ${after.why}` : "";
        const tail = [local, status].filter(Boolean).join("; ");
        const why0 = ["landed" + (local ? ` ${local}` : ""), status].filter(Boolean).join("; ");
        const why = out.length ? `PARTLY landed: ${outWords}; ${requeued}${tail ? `; ${tail}` : ""}` : why0;
        const f = await finish(item, out.length ? done.landed : undefined, saved, watchingCi);
        if ("failed" in f) {
          unpublish(item, f.failed);
          return;
        }
        if (watchingCi && saved) {
          if (await watchPublished(item, saved.candidate, f.said)) return;
          if (tidying) f.said.push(...(await tidy(root, item, out.length ? done.landed : undefined)));
        }
        const full = [why, ...f.said, ...(l?.bounds ?? [])].join("; ");
        move(item.id, "landed", full);
        report.steps.push({ id: item.id, outcome: "landed", why: full });
        if (out.length) report.notes.push(`${item.id}: left out ${out.map((o) => o.name).join(", ")}; re-queued as ${requeued.split(" ")[0]}`);
        say(`${item.id}  ${full}`);
      }
      if (!apply) return;
      if (worked) lastWork = Date.now();
      // Entries that only wait on a red trunk: stop, naming it; a mend enqueued later is taken by the next run (or this one, under --watch).
      if (waitingOnRed && !worked) {
        if (opts.watch && Date.now() - lastWork < idleMs) {
          await new Promise((r) => setTimeout(r, pollMs));
          continue;
        }
        report.status = "stopped";
        report.code = 3;
        report.stopped = "trunk is red; only entries tagged mend proceed";
        return;
      }
      if (worked) continue;
      if (!opts.watch) return;
      if (Date.now() - lastWork >= idleMs) {
        report.status = "idle";
        return;
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  };
  if (!apply) {
    await body();
    return report;
  }
  try {
    await withLock(leaseHome(root), leaseName(trunk), body, { ttlMs: 7 * 86_400_000, waitMs: 0 });
  } catch (e) {
    if (!String((e as Error).message).startsWith("could not take")) throw e;
    report.status = "refused";
    report.stopped = `another \`hs landing run\` holds the lease for ${trunk} (${holder(root, trunk)})`;
  }
  return report;
}

export function renderRun(r: RunReport): string {
  const out = [`landing run on ${r.trunk}${r.apply ? "" : " (dry run: nothing written; --apply to run)"}`];
  for (const s of r.steps) out.push(`  ${s.id}  ${s.outcome}: ${s.why}`);
  for (const n of r.notes) out.push(`  · ${n}`);
  if (!r.steps.length && !r.notes.length && r.status !== "refused") out.push("  nothing to run");
  out.push(r.stopped ? `${r.status}: ${r.stopped}` : r.status);
  return out.join("\n");
}
