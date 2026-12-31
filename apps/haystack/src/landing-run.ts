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
import type { RunContext } from "./run-context.ts";
import { execute } from "./execute.ts";
import { queueWords, whyFailed } from "./capability-run.ts";
import { landPublishProblem } from "../../../packages/protocol/src/index.ts";
import { resolve } from "./capabilities.ts";
import { commonDir } from "./lanes.ts";
import { land } from "./land.ts";
import { findChange } from "./land-batch.ts";
import { leftOut, trunkFailure, whyNothing, type Landing } from "./landing-record.ts";
import { age, enqueue, mergePhases, readQueue, resolveRef, superseded, transition, type Phases, type Publication, type Queue, type QueueItem } from "./landing-queue.ts";
import type { FailedTest } from "./evidence.ts";
import { ciStatus, ciTimes, destination, evidenceOf, noDestination, outOfStep, publish, tidy, trunkSha, trunkStatus, type TrunkStatus } from "./landing-trunk.ts";
import { lockPath, withLock } from "./lock.ts";
import { existsSync, readFileSync } from "node:fs";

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
  /** An entry landed without all its lanes: the run ends with 1 (NS-1128). */
  partly?: boolean;
  steps: Step[];
  /** The tests that failed the gate of an entry, for what else is known of them (NS-942). */
  failed?: FailedTest[];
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
  /** The tests that failed its gate (NS-942). */
  tests?: FailedTest[];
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
    const tests = l.gate && !l.gate.passed ? l.gate.evidence.verdicts.flatMap((v) => v.failed ?? []) : [];
    const lost = (e: Executed): Executed => ({ ...e, ...(phases ? { phases } : {}), ...(tests.length ? { tests } : {}) });
    if (l.status === "landed") {
      const out = leftOut(l);
      return { phases, landing: l, landed: l.changes.filter((c) => c.status === "stacked").map((c) => c.lane ?? c.name), ...(out.length ? { leftOut: out } : {}) };
    }
    if (l.status === "reverts-refused") return lost({ reverts: true, failed: `hs land: refused by the reverts guard: it deletes ${l.reverts?.files.length ?? 0} file(s) ${l.trunk} touched in the last ${l.reverts?.days} days (${(l.reverts?.files ?? []).slice(0, 5).join(", ")}); a person names it: hs landing enqueue ${names.join(",")} --allow-reverts WHY --apply (exit 5)`.slice(0, 600) });
    const tf = trunkFailure(l);
    if (tf) return lost({ failed: tf.why.slice(0, 900), next: tf.next });
    const gate = l.gate && !l.gate.passed ? `; gate ${l.gate.name}: ${[...l.gate.failures.filter((f) => f.includes("(fail)")), ...l.gate.failures.filter((f) => !f.includes("(fail)"))].slice(0, 2).join(" · ")}` : "";
    const why = l.status === "nothing-to-land" ? whyNothing(l) : [...(l.refusals ?? []), ...(l.leaseRefusals ?? [])].join("; "); // NS-959: a refusal says which
    return lost({ failed: `hs land: ${l.status}${l.failure ? ` (${l.failure})` : ""}${gate}${why ? `: ${why}` : ""}`.slice(0, why ? 900 : 400) });
  } catch (e) {
    return { failed: `hs land: ${(e as Error).message}`.slice(0, 400) };
  }
}

/** What came of looking at one entry: it moved; it waits for something of its own; it waits for a red trunk; or the run stops here. */
type Went = "moved" | "waits" | "trunk red" | "stop";
interface CiWait { state: "green" | "red" | "unknown" | "timeout"; why: string }
const at = (sha: string) => sha.slice(0, 8);

/** One run of the queue for one trunk. The queue's file is the state; this holds the run's settings and what it reports. */
class QueueRun {
  readonly report: RunReport;
  private readonly root: string;
  private readonly apply: boolean;
  private readonly publishing: boolean;
  private readonly tidying: boolean;
  private readonly ciDeclared: boolean;
  private readonly watchingCi: boolean;
  private readonly say: (line: string) => void;
  private readonly clock: () => number;
  /** NS-612: phase times measured since the last transition ride on the next one (reset when an entry starts). */
  private pending: Phases | undefined;

  constructor(private readonly ctx: RunContext, private readonly trunk: string, private readonly opts: RunOptions) {
    const land = ctx.config.land;
    this.root = ctx.root;
    this.apply = !!opts.apply;
    this.publishing = land?.publish === "push";
    this.tidying = land?.tidy === true;
    this.ciDeclared = !!land?.ci_status;
    this.watchingCi = this.ciDeclared && this.publishing;
    this.say = opts.say ?? quiet;
    this.clock = opts.now ?? Date.now;
    this.report = { trunk, apply: this.apply, status: "drained", steps: [], notes: [] };
  }

  /** Takes the entries in order until nothing is left to do, something stops it, or --watch has waited long enough. */
  async work(): Promise<void> {
    const idleMs = this.opts.idleMs ?? 30_000;
    const pollMs = this.opts.pollMs ?? Math.max(5, Math.min(1000, Math.floor(idleMs / 4)));
    let lastWork = Date.now();
    for (;;) {
      const q = readQueue(this.root);
      if (this.stuck(q)) return;
      if (this.apply && (await this.retryMoved(q))) continue;
      const went = new Set<Went>();
      for (const item of q.items.filter((i) => i.trunk === this.trunk && ["queued", "gating", "landing", "waiting-for-ci"].includes(i.state))) {
        this.pending = undefined;
        const w = await this.entry(item);
        if (w === "stop") return;
        went.add(w);
      }
      if (!this.apply) return;
      if (went.has("moved")) {
        lastWork = Date.now();
        continue;
      }
      if (!this.opts.watch || Date.now() - lastWork >= idleMs) {
        // Entries that only wait on a red trunk: stop, naming it; a mend enqueued later is taken by the next run (or this one, under --watch).
        if (went.has("trunk red")) this.stop("trunk is red; only entries tagged mend proceed", 3);
        else if (this.opts.watch) this.report.status = "idle";
        return;
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  private stop(why: string, code?: number): "stop" {
    this.report.status = "stopped";
    if (code !== undefined) this.report.code = code;
    this.report.stopped = why;
    return "stop";
  }

  private step(item: QueueItem, outcome: Step["outcome"], why: string): void {
    this.report.steps.push({ id: item.id, outcome, why });
  }

  private note(n: string): void {
    if (!this.report.notes.includes(n)) this.report.notes.push(n);
  }

  private move(id: string, to: Parameters<typeof transition>[2], reason: string, sha?: string): void {
    if (this.apply) transition(this.root, id, to, { reason, apply: true, ...(sha ? { trunkSha: sha } : {}), ...this.take() });
  }

  private take(): { phases?: Phases } {
    const p = this.pending;
    this.pending = undefined;
    return p ? { phases: p } : {};
  }

  private async timed<T>(phase: "publishMs" | "ciMs", fn: () => Promise<T> | T): Promise<T> {
    const t0 = performance.now();
    try {
      return await fn();
    } finally {
      this.pending = mergePhases(this.pending, { [phase]: Math.round(performance.now() - t0) });
    }
  }

  /** An entry that landed and was not published, or that turned the remote red, stops every run until a person resolves it. */
  private stuck(q: Queue): boolean {
    const held = (state: string) => q.items.find((i) => i.trunk === this.trunk && i.state === state);
    const [unpublished, red] = [held("unpublished"), held("remote-red")];
    if (unpublished) this.stop(`${unpublished.id} is landed but not published (${unpublished.why ?? "no reason"}); resolve it, then hs landing resume ${unpublished.id} --apply`);
    else if (red) this.stop(`${red.id} is remote-red (${red.why ?? "no reason"}); mend trunk, then hs landing resume ${red.id} --apply`, 4);
    return !!(unpublished || red);
  }

  /** NS-566: a left-out lane failed at a sha against a trunk; it is gated again only when its lane or trunk has moved since (or a person resumes it). */
  private async retryMoved(q: Queue): Promise<boolean> {
    let changed = false;
    for (const item of q.items) {
      const failedAt = item.state === "failed" && item.trunk === this.trunk ? item.history[item.history.length - 1]?.trunkSha : undefined;
      if (!failedAt || superseded(q, item)) continue;
      const names = item.refs.map((r) => r.name);
      const now = await Promise.all(names.map((n) => resolveRef(this.root, n).catch(() => undefined)));
      const tip = trunkSha(this.root, item.trunk);
      if (now.some((n, i) => n && n.sha !== item.refs[i]!.sha)) {
        const e = await enqueue(this.root, names, { ...asEnqueued(item), batch: item.batch, reason: `${names.join(", ")} moved since ${item.id} failed`, apply: true });
        this.say(`${item.id}  its lane moved since it failed; queued again as ${e.entries.map((x) => x.id).join(", ")}`);
        changed = true;
      } else if (tip !== failedAt) {
        this.move(item.id, "queued", `trunk moved since it failed (${at(failedAt)} → ${tip?.slice(0, 8)}); gated again`);
        this.say(`${item.id}  trunk moved since it failed; gating again`);
        changed = true;
      }
    }
    return changed;
  }

  /** One entry, from wherever an earlier run left it. */
  private async entry(item: QueueItem): Promise<Went> {
    const publication = item.history.findLast((step) => step.publication)?.publication;
    const evidence = publication ? "saved judged candidate" : await evidenceOf(this.root, item);
    if (evidence) return this.resume(item, evidence, publication);
    if (item.state !== "queued") return this.interrupted(item);
    // NS-600: publishing needs one upstream to push to; say so before anything lands, never after (a landing that cannot publish is stuck).
    const unreachable = this.publishing ? noDestination(this.root, item.trunk) : undefined;
    if (unreachable) {
      const why = `${item.id} not started: [land] publish = "push" ${unreachable}; it stays queued, nothing landed`;
      this.step(item, "skipped", why);
      this.say(why);
      return this.stop(why, 1);
    }
    return (item.needsCi && (await this.ownCi(item))) || this.onTrunk(item);
  }

  /** It is on trunk already: publish it where that is still to do, and call it landed. */
  private async resume(item: QueueItem, evidence: string, publication?: Publication): Promise<Went> {
    if (item.state === "queued") this.move(item.id, "gating", "resumed from evidence");
    if ((this.publishing || publication) && !this.apply) {
      this.step(item, "skipped", "publication needs reconciliation; use --apply");
      return "waits";
    }
    if (publication && !this.publishing) return this.unpublished(item, "restore publish = push to reconcile the saved candidate");
    let more = "";
    if (this.publishing) {
      await this.keepLeftOut(item, publication?.leftOut ?? [], publication?.candidate);
      const said = await this.finish(item, publication?.landed, publication);
      if (said === "stop") return said;
      more = said.length ? `; ${said.join("; ")}` : "";
    }
    this.move(item.id, "landed", `already landed: ${evidence}${more}`);
    this.step(item, "already-landed", `${evidence}${more}`);
    this.say(`${item.id}  already landed (${evidence})${more}`);
    return "moved";
  }

  /** Mid-run with nothing on trunk: gating is safe to retry; past that something may have been published, so a person decides. */
  private interrupted(item: QueueItem): Went {
    if (item.state === "gating") {
      const base = item.history.at(-1)?.trunkSha;
      if (this.publishing && (!base || trunkSha(this.root, item.trunk) !== base)) return this.unpublished(item, "trunk changed during an interrupted gate with no saved candidate");
      this.move(item.id, "queued", "interrupted while gating; retried");
      return this.apply ? "moved" : "waits";
    }
    return this.failed(item, `interrupted while ${item.state}; nothing of it is on trunk, but it may have been published: check, then hs landing resume`);
  }

  private failed(item: QueueItem, why: string): Went {
    this.move(item.id, "failed", why);
    this.step(item, "failed", why);
    this.say(`${item.id}  failed: ${why}`);
    return "moved";
  }

  /** NS-556: an entry that needs CI gates only once each of its refs' shas has a green run of its own. Nothing when it has. */
  private async ownCi(item: QueueItem): Promise<Went | undefined> {
    if (!this.ciDeclared) {
      const why = "needs CI, and [land] ci_status is not declared; it stays queued";
      this.step(item, "skipped", why);
      this.note(`${item.id}: waits, ${why}`);
      return "waits";
    }
    if (!this.apply) return undefined;
    for (const r of item.refs) {
      const w = await this.waitCi(r.sha, ciTimes(this.ctx.config.land).timeoutMs, false, r.name);
      if (w.state === "green") continue;
      const ref = `${r.name}@${at(r.sha)}`;
      if (w.state === "red") return this.failed(item, `needs CI: CI is red on ${ref}: ${w.why}`);
      const hold = w.state === "timeout" ? `CI on ${ref} did not finish: ${w.why}` : `CI cannot say for ${ref}: ${w.why}`;
      this.step(item, "skipped", `needs CI: ${hold}; it stays queued`);
      this.say(`${item.id}  waits: needs CI: ${hold}`);
      if (w.state === "timeout") return this.stop(`${item.id} not started: needs CI: ${hold}; it stays queued, run again later`, 6);
      this.note(`${item.id}: waits, needs CI: ${hold}`);
      return "waits";
    }
    return undefined;
  }

  /** Trunk's CI and status, then the landing: a red trunk takes only a mend. A dry run reads git only: it does not run the status task, which is a command. */
  private async onTrunk(item: QueueItem): Promise<Went> {
    const ci = this.apply && this.ciDeclared ? await this.trunkCi(item) : undefined;
    if (ci?.state === "timeout") return this.stop(`${item.id} not started: CI on trunk ${item.trunk}@${at(ci.sha)} did not finish (${ci.why}); it stays queued, run again later`, 6);
    const before = this.apply ? await trunkStatus(this.ctx) : undefined;
    const red = ci?.state === "red" ? `CI on trunk is red (${ci.why})` : before?.state === "red" ? `trunk is red (${before.why})` : undefined;
    if (red && !item.tags.includes("mend")) {
      this.note(`${item.id}: waits, ${red}`);
      return "trunk red";
    }
    const noted = this.trunkWords(item, before, ci);
    // NS-618: an undeclared trunk_status is a setting a new adopter has no reason to know: it is recorded, and said only under --verbose.
    const aloud = noted === UNDECLARED && !this.opts.verbose ? "" : noted;
    if (!before) return this.wouldLand(item, aloud);
    const apart = this.publishing ? outOfStep(this.root, item.trunk) : undefined;
    if (apart) {
      const why = `${item.id} not started: it could not be published, since ${apart}; it stays queued, nothing was gated`;
      this.step(item, "skipped", why);
      this.say(why);
      return this.stop(why, 1);
    }
    return this.landEntry(item, before, noted, aloud);
  }

  /** NS-558: trunk's head may still have CI running; wait for it (bounded), and follow trunk if it moves meanwhile. */
  private async trunkCi(item: QueueItem): Promise<(CiWait & { sha: string }) | undefined> {
    const began = this.clock();
    const { timeoutMs } = ciTimes(this.ctx.config.land);
    for (let ci: (CiWait & { sha: string }) | undefined; ; ) {
      const sha = trunkSha(this.root, item.trunk);
      if (!sha) return ci;
      ci = { ...(await this.waitCi(sha, Math.max(0, timeoutMs - (this.clock() - began)), false, item.trunk)), sha };
      const now = trunkSha(this.root, item.trunk);
      if (ci.state === "timeout" || now === sha) return ci;
      this.say(`trunk ${item.trunk} moved to ${now?.slice(0, 8)} while waiting; reading CI again`);
    }
  }

  private trunkWords(item: QueueItem, before?: TrunkStatus, ci?: CiWait): string {
    const task = this.ctx.config.land?.trunk_status;
    if (!before) return task ? `trunk status is read from repo:${task} before it runs` : UNDECLARED;
    if (!before.declared) return UNDECLARED;
    if (before.state === "unknown") return `trunk status unknown: ${before.why}`;
    if (before.state === "red" || ci?.state === "red") return `trunk is red; ${item.id} is a mend`;
    return ci?.state === "unknown" ? `CI status unknown: ${ci.why}` : "";
  }

  private wouldLand(item: QueueItem, aloud: string): Went {
    const support = this.ctx.config.land?.queue_support;
    const via = support ? `repo:${support}` : "hs land";
    const thenDo = [this.publishing && `push ${this.trunk} to its upstream`, this.watchingCi && "watch CI for the pushed sha", this.tidying && "tidy the lane if it is clean"].filter(Boolean).join(", ");
    this.step(item, "would-land", `via ${via}${item.needsCi ? "; needs green CI on its own sha first (read at --apply)" : ""}${aloud ? `; ${aloud}` : ""}${thenDo ? `; then ${thenDo}` : ""}`);
    this.say(`${item.id}  would land via ${via}`);
    return "waits";
  }

  /** The landing itself: by the repository's task or hs land, and then what follows from it. */
  private async landEntry(item: QueueItem, before: TrunkStatus, noted: string, aloud: string): Promise<Went> {
    // NS-567: the first thing a person sees, before the gate takes its time.
    const tip = trunkSha(this.root, item.trunk);
    if (before.declared || this.opts.verbose) this.say(`trunk ${item.trunk}${tip ? `@${at(tip)}` : ""}: ${before.declared ? before.state : "status unknown"}`);
    this.say(`landing ${item.id} (${item.refs.length} lane${item.refs.length === 1 ? "" : "s"}: ${item.refs.map((r) => r.name).join(", ")})`);
    if (aloud) this.say(`${item.id}  ${aloud}; proceeding`);
    for (const f of before.failed ?? []) this.say(`CI on ${item.trunk} failed since the last landing: ${f}`);
    const upstream = this.publishing ? destination(this.root, item.trunk) : undefined;
    this.move(item.id, "gating", `run by ${this.ctx.runner}${noted ? `; ${noted}` : ""}`, tip);
    const done = await execution(this.ctx, item);
    if (done.phases) this.pending = mergePhases(this.pending, done.phases);
    if (done.failed) {
      if (done.tests) (this.report.failed ??= []).push(...done.tests);
      if (done.reverts) this.report.code ??= 5;
      const went = this.failed(item, done.failed);
      if (done.next) this.say(`next: ${done.next}; then hs landing resume ${item.id} --apply`);
      return went;
    }
    const l = done.landing;
    const saved = upstream && l?.judged && l.gate?.passed ? {
      base: l.from, candidate: l.judged, receipt: l.receipt, remote: upstream.remote, ref: upstream.ref,
      endpoint: upstream.endpoint, landed: done.landed ?? [], leftOut: done.leftOut,
    } : undefined;
    transition(this.root, item.id, "landing", { apply: true, reason: "gate passed", publication: saved, ...this.take() });
    const requeued = await this.keepLeftOut(item, done.leftOut ?? [], l?.judged);
    // The entry waits for CI while the status is read (a status task may block until CI answers), so a crash then leaves it waiting-for-ci.
    if (this.ctx.config.land?.trunk_status || this.watchingCi) this.move(item.id, "waiting-for-ci", "landed; reading trunk status");
    return this.afterLanding(item, done, before, requeued, saved);
  }

  /** It is on the local trunk: read trunk's status again, publish, and say who landed and who did not. */
  private async afterLanding(item: QueueItem, done: Executed, before: TrunkStatus, requeued: string, saved?: Publication): Promise<Went> {
    const after = await trunkStatus(this.ctx);
    if (after.state === "red" && before.state !== "red") return this.remoteRed(item, `trunk reads red after this landed: ${after.why}`);
    const out = done.leftOut ?? [];
    // NS-590: without [land] publish, landed means on the local trunk only: say so, and what pushes. An undeclared trunk status is left out (the line before the run already says it).
    const local = this.publishing ? "" : `on local ${item.trunk} only, not pushed ([land] publish = "push" pushes)`;
    const status = after.state === "green" ? "trunk green" : after.declared ? `trunk ${after.state}${before.state === "red" ? " (still, after a mend)" : ""}: ${after.why}` : "";
    // NS-493: a batch that landed without every member did not land plainly: say who landed and who did not, and keep the left-out lanes queued as an entry of their own.
    const partly = `PARTLY landed: ${done.landed?.join(", ") || "none"} landed; LEFT OUT ${out.map((o) => `${o.name} (${o.why})`).join(", ")}; ${requeued}`;
    const how = out.length ? [partly, local, status] : [`landed${local ? ` ${local}` : ""}`, status];
    const said = await this.finish(item, out.length ? done.landed : undefined, saved);
    if (said === "stop") return said;
    const full = [...how.filter(Boolean), ...said, ...(done.landing?.bounds ?? [])].join("; ");
    this.move(item.id, "landed", full);
    this.step(item, "landed", full);
    if (out.length) this.report.partly = true;
    if (out.length) this.report.notes.push(`${item.id}: left out ${out.map((o) => o.name).join(", ")}; re-queued as ${requeued.split(" ")[0]}`);
    this.say(`${item.id}  ${full}`);
    return "moved";
  }

  private remoteRed(item: QueueItem, why: string): "stop" {
    this.move(item.id, "remote-red", why);
    this.step(item, "remote-red", why);
    this.say(`${item.id}  ${why}`);
    return this.stop(`${item.id}: ${why}; mend trunk, then hs landing resume ${item.id} --apply`, 4);
  }

  private unpublished(item: QueueItem, failed: string): "stop" {
    const why = `landed, not published: ${failed}; resolve it, then hs landing resume ${item.id} --apply`;
    this.move(item.id, "unpublished", why);
    this.step(item, "unpublished", why);
    this.say(`${item.id}  ${why}`);
    return this.stop(`${item.id}: ${why}`);
  }

  /** After a landing: publish, watch CI for the pushed sha, then tidy, which waits until CI is green. What to say of it. */
  private async finish(item: QueueItem, landed: string[] | undefined, publication: Publication | undefined): Promise<string[] | "stop"> {
    const said: string[] = [];
    if (this.publishing) {
      if (!publication) return this.unpublished(item, "no saved judged candidate and destination; inspect local and remote trunk before publishing");
      const p = await this.timed("publishMs", () => publish(this.root, item.trunk, publication));
      if ("failed" in p) return this.unpublished(item, p.failed);
      said.push(`published ${at(p.sha)}`);
      if (this.watchingCi) {
        const why = await this.watchPublished(item, publication.candidate);
        if (why === "stop") return why;
        said.push(why);
      }
    }
    if (this.tidying) said.push(...(await tidy(this.root, item, landed)));
    return said;
  }

  /** CI for the exact sha that was pushed: green is said; red, or a timeout that leaves the entry waiting-for-ci, stops the run. */
  private async watchPublished(item: QueueItem, sha: string): Promise<string> {
    // Walk the entry to waiting-for-ci from wherever it is, each step an allowed transition.
    const state = readQueue(this.root).items.find((i) => i.id === item.id)?.state ?? item.state;
    const path = ["queued", "gating", "landing", "waiting-for-ci"] as const;
    for (const to of path.slice(path.indexOf(state as (typeof path)[number]) + 1)) this.move(item.id, to, to === "waiting-for-ci" ? "published; watching CI for the pushed sha" : "resumed from evidence");
    const w = await this.waitCi(sha, ciTimes(this.ctx.config.land).timeoutMs, true, item.trunk);
    if (w.state === "green") return `CI green on ${at(sha)}`;
    if (w.state === "red") return this.remoteRed(item, `pushed ${at(sha)} and CI is red: ${w.why}`);
    const why = `waiting for CI on pushed ${at(sha)}: ${w.why}; run hs landing run --apply again to keep watching`;
    this.step(item, "waiting-for-ci", why);
    this.say(`${item.id}  ${why}`);
    return this.stop(`${item.id}: ${why}`, 6);
  }

  /** NS-558: polls CI for one sha until it is green or red, or `budgetMs` passes. Says once that it is waiting. */
  private waitCi(sha: string, budgetMs: number, unknownWaits: boolean, label: string): Promise<CiWait> {
    const { pollMs, timeoutMs } = ciTimes(this.ctx.config.land);
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    return this.timed("ciMs", async () => {
      const start = this.clock();
      for (let told = false; ; told = true) {
        const { state, why } = await ciStatus(this.ctx, sha);
        if (state === "green" || state === "red" || (state === "unknown" && !unknownWaits)) return { state, why };
        if (!told) this.say(`waiting for CI on ${label}@${at(sha)} (${state === "pending" ? "still running" : "no answer yet"}; checking every ${pollMs / 1000}s, up to ${timeoutMs / 1000}s)`);
        if (this.clock() - start + pollMs > budgetMs) return { state: "timeout", why: `${why}; gave up after ${Math.round((this.clock() - start) / 1000)}s` };
        await sleep(pollMs);
      }
    });
  }

  /** The lanes a landing left out, kept as a failed entry of their own (NS-493), not gated again until the lane or trunk changes. How to say so. */
  private async keepLeftOut(item: QueueItem, out: NonNullable<Executed["leftOut"]>, sha?: string): Promise<string> {
    if (!out.length) return "";
    const names = out.map((o) => o.name);
    const reason = `left out of ${item.id}: ${out.map((o) => `${o.name}: ${o.why}`).join("; ")}`;
    const existing = readQueue(this.root).items.find((entry) => entry.reason === reason);
    const entries = existing ? [existing] : (await enqueue(this.root, names, { ...asEnqueued(item), batch: true, reason, apply: true })).entries;
    const failedAt = sha ? `trunk ${item.trunk}@${at(sha)}` : item.trunk;
    for (const e of entries) {
      if ("state" in e && e.state !== "queued") continue;
      this.move(e.id, "failed", `${reason}; failed at ${e.refs.map((r) => `${r.name}@${at(r.sha)}`).join(", ")} on ${failedAt}; not gated again until the lane or trunk changes, or hs landing resume ${e.id} --apply`, sha);
    }
    return `${entries.map((e) => e.id).join(", ")} kept as failed for the left-out ${names.join(", ")}`;
  }
}

const UNDECLARED = "trunk status unknown (no [land] trunk_status declared)";

/** What an entry was enqueued with, for one that takes its place. */
const asEnqueued = (item: QueueItem) => ({
  tags: item.tags,
  trunk: item.trunk,
  ...(item.acceptConfig ? { acceptConfig: item.acceptConfig.reason } : {}),
  ...(item.needsCi ? { needsCi: true } : {}),
  ...(item.allowReverts ? { allowReverts: item.allowReverts.reason } : {}),
});

/** Works the queue under the trunk's lease. */
export async function runQueue(asked: RunContext, trunk: string, opts: RunOptions = {}): Promise<RunReport> {
  const ctx = entering(asked); // a landing runs its gate (NS-614)
  const { root, config } = ctx;
  const bad = landPublishProblem(config.land);
  if (bad) throw new Error(bad);
  for (const k of ["trunk_status", "queue_support", "ci_status"] as const) {
    const n = config.land?.[k];
    if (n && !resolve(config, `repo:${n}`)) throw new Error(`[land] ${k} = "${n}" names no [support.${n}] task`);
  }
  const run = new QueueRun(ctx, trunk, opts);
  if (!opts.apply) {
    await run.work();
    return run.report;
  }
  try {
    await withLock(leaseHome(root), leaseName(trunk), () => run.work(), { ttlMs: 7 * 86_400_000, waitMs: 0 });
  } catch (e) {
    if (!String((e as Error).message).startsWith("could not take")) throw e;
    run.report.status = "refused";
    run.report.stopped = `another \`hs landing run\` holds the lease for ${trunk} (${holder(root, trunk)})`;
  }
  return run.report;
}

export function renderRun(r: RunReport): string {
  const out = [`landing run on ${r.trunk}${r.apply ? "" : " (dry run: nothing written; --apply to run)"}`];
  for (const s of r.steps) out.push(`  ${s.id}  ${s.outcome}: ${s.why}`);
  for (const n of r.notes) out.push(`  · ${n}`);
  if (!r.steps.length && !r.notes.length && r.status !== "refused") out.push("  nothing to run");
  out.push(r.stopped ? `${r.status}: ${r.stopped}` : r.status);
  return out.join("\n");
}
