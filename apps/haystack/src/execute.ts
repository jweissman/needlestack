// Executes one resolved capability, streaming events and ending in a receipt
// bound to the capability version, inputs, runner and revision.

import { openWork } from "./effective.ts";
import { goneBaseline, shapeProblems } from "./requirements.ts";
import { existsSync } from "node:fs";
import { type Excuses, failedTests, type Flake, passAlone } from "./flakes.ts";
import { inScope, memoized, ranSomething, statusLines, statusZ } from "./gitmemo.ts";
import { commandForm, commandText, type Command, type HaystackConfig, type Ratchet, type Receipt, type RunEvent, type RunStatus } from "../../../packages/protocol/src/index.ts";
import { acceptSnapshot, hydrate, keepEvidence, type Facts } from "./facts.ts";
import { OUTCOME_TABLE, type Outcome, envelope, judge as verdictOf, nextSteps, notRun, outcomeOf as envelopeOutcome, outcomeRow, pinObservation, providerObservation, ratchetObservation, reasons, type Envelope, type Observation } from "./evidence.ts";
import { resolve, type Capability } from "./capabilities.ts";
import { taskOf } from "./invocations.ts";
import { atlasPins, checkAtlasPins, runAtlasPins } from "./pins.ts";
import { headOf, keepHead } from "./head.ts";
import { record } from "./ledger.ts";
import { lostAt } from "./lost.ts";
import { toolVersion } from "./version.ts";
import { censusGone, censusNext, notePins, noteRatchets } from "./anatomy.ts";
import { since } from "./style.ts";
export { since };
export { toolVersion } from "./version.ts";
import { collector, entering, notObserved, observing, type Policy } from "./observation.ts";
import { cached, keepPass, passFor, readings, recordedResult, recordReading, series, sourceTime, mistakenDirection, noBaseline, type PassRecord, keepMeasureTime } from "./measure.ts";
import { expandSources, isDefect, isWork, readRegister, type Item } from "./register.ts";
import { gitText } from "./git.ts";

export interface RunContext {
  root: string;
  config: HaystackConfig;
  runner: string;
  revision: string;
  /** Ignore cached results and re-run every check. */
  fresh?: boolean;
  /** false: judge only. A requirement that needs a command is unknown, naming it, and the command is not run (NS-395). Default: run. */
  run?: boolean;
  /** true: a ratchet read from a support task starts no task (NS-836). One with no kept pass on these files is unknown, with its last reading and age. */
  still?: boolean;
  /** Set by who will not wait: the long tasks that were not started, for them to run later (NS-932, putOff). */
  wanted?: Set<string>;
  /** The observation policy (observation.ts): a read observes, a command documented to collect says so. Default: collect. */
  policy?: Policy;
  /** The support tasks this gate run has already run, by name (NS-450): a task runs once however many requirements read it. Set by runGate. */
  tasks?: Map<string, Promise<TaskRun>>;
  /** Set by a landing: a test file that fails a suite may pass alone, and is then a flake (flakes.ts, NS-656). */
  excuses?: Excuses;
  /** Set by a landing: the machine's slot, kept for its whole gate. */
  slot?: import("./slots.ts").GateSlot;
  /** Set by hs check: a task that declares a report writes it, and what it says is kept here (NS-841). */
  reports?: import("./spec-report.ts").SuiteReport[];
  /** The work items of the mission whose targets are being judged, picked from the register (NS-756). */
  inScope?: (items: Item[]) => Promise<Item[]>;
  /** The .haystack text `config` came from, empty without one (NS-696): an acceptance names its digest. */
  configText?: string;
  /** NS-927: filled by measuring, for a gate run whose result carries no readings: what to say beside the verdict. */
  said?: Set<string>;
}

/** What one run of a support task left: its receipt (none when the cache answered) and its output, stdout and stderr together. */
export interface TaskRun {
  receipt?: Receipt;
  /** The whole output of a run; from the cache, the end of the passing run's. Undefined when a cached pass kept none. */
  output?: string;
  /** Answered from the cache, not run: the key's digest and the pass. */
  hit?: PassRecord;
  /** The cache key's globs, when the task declares cache_inputs. */
  globs?: string[];
  /** Read from this gate run's earlier run of the same task. */
  again?: boolean;
  /** The run failed, and every test that failed passed when its file ran alone (NS-656). */
  flakes?: Flake[];
}

/** The lines of a pass a cache entry keeps: enough for a summary at the end. */
const KEPT_LINES = 120;
const KEPT_CHARS = 16000;
const keptOutput = (lines: string[]) => lines.slice(-KEPT_LINES).join("\n").slice(-KEPT_CHARS);

/**
 * Runs a support task through the capability path, once per `tasks` memo (NS-450): a second request for the same task in the
 * same gate run returns the first's answer instead of running again. A passing task that declares cache_inputs is reused
 * at an unchanged digest (never under --fresh); its output is kept so a ratchet reading it can be answered from the cache.
 * `needOutput` refuses a cached pass that kept none.
 */
export async function supportRun(ctx: RunContext, name: string, gateName: string, needOutput = false): Promise<TaskRun> {
  const memo = (ctx.tasks ??= new Map());
  const earlier = memo.get(name);
  if (earlier) {
    const r = await earlier;
    if (!(needOutput && r.output === undefined)) return { ...r, again: true };
  }
  const task = ctx.config.support![name]!;
  const globs = task.cache_inputs?.length ? task.cache_inputs : undefined;
  const go = async (useCache: boolean): Promise<TaskRun> => {
    const pass = globs ? await passFor(ctx.root, name, task.command, globs, toolVersion().version, task) : undefined;
    // A cached pass at an unchanged digest is an observation a read may use; starting the task is not.
    if (observing(ctx) && !(useCache && pass?.hit && !(needOutput && pass.hit.output === undefined))) collector(ctx, `support task ${name}`, () => undefined);
    if (useCache && pass?.hit && !ctx.fresh && !(needOutput && pass.hit.output === undefined)) {
      // NS-372: a reused pass leaves a receipt too, so `hs support NAME --last` can say the command did not run.
      const at = new Date().toISOString();
      const resolved = resolve(ctx.config, `repo:${name}`);
      record(ctx.root, {
        type: "receipt", run: `gate-${gateName}-${name}-${Date.now().toString(36)}`, status: "passed",
        capability: { name: `repo:${name}`, version: resolved?.version ?? "unknown", source: resolved?.source ?? "unresolved" },
        revision: ctx.revision, runner: ctx.runner, started_at: at, finished_at: at, exit_code: 0,
        outputs: { cached: { at: pass.hit.at, revision: pass.hit.revision }, inputs_digest: pass.digest }, origin: "requested", tool: toolVersion(),
      });
      const report = ctx.reports && task.report !== undefined ? (await import("./spec-report.ts")).keptReport(ctx.root, name, pass.hit) : undefined;
      if (report) ctx.reports!.push(report);
      return { hit: pass.hit, output: pass.hit.output, globs };
    }
    const lines: string[] = [];
    const alone = (file: string, heard: (e: RunEvent) => void = () => {}) => execute(ctx, gateWords({ run: `gate-${gateName}-${task.alone}-${Date.now().toString(36)}`, capability: `repo:${task.alone}`, args: [file], origin: "requested" }), heard);
    const only = task.alone ? ctx.excuses?.only?.get(name) : undefined;
    if (only?.length) {
      let receipt: Receipt | undefined;
      for (const file of only) {
        receipt = await alone(file, (e) => void (e.kind === "output" && e.message !== undefined && lines.push(e.message)));
        if (receipt.status !== "passed") break;
      }
      return { receipt, output: lines.join("\n"), globs };
    }
    const receipt = await execute(ctx, { run: `gate-${gateName}-${name}-${Date.now().toString(36)}`, capability: `repo:${name}`, origin: "requested" }, (e) => {
      if (e.kind === "output" && e.message !== undefined) lines.push(e.message);
    });
    const output = lines.join("\n");
    if (pass && receipt.status === "passed") keepPass(ctx.root, name, pass.digest, ctx.revision, keptOutput(lines));
    let flakes: Flake[] | undefined;
    if (receipt.status === "failed" && ctx.excuses && task.alone) {
      flakes = await passAlone(ctx.root, name, output, ctx.excuses, async (file) => (await alone(file)).status === "passed");
      if (flakes) ctx.excuses.found.push(...flakes);
      else ctx.excuses.failed?.set(name, [...new Set((failedTests(output) ?? []).map((f) => f.file))]);
    }
    return { receipt, output, globs, ...(flakes ? { flakes } : {}) };
  };
  const run = go(true);
  memo.set(name, run);
  return run;
}

export interface Request {
  run: string;
  capability: string;
  inputs?: Record<string, string>;
  /**
   * Words for a support command from the person at the terminal (`hs land feature-x`, `hs test tokenizer`): the
   * command sees them as "$@", as a wrapper such as script/support expects. They are data to the shell, never code.
   */
  args?: string[];
  origin?: Receipt["origin"];
}

/**
 * NS-517: the requests that entered at a person's terminal (or from hs's own landing queue), and so may carry words.
 * A request is marked by being passed through terminalWords / queueWords, which only those two entry points call;
 * an MCP call, a job or a request built anywhere else is not in the set, and the one check in executeOnce refuses
 * its args. `origin: "direct"` is not the proof: MCP sets it too. (A gate's one use of words, a failed test file's own path, is marked here.)
 */
const withWords = new WeakSet<Request>();
/** The CLI entry point's mark: `hs <task> WORDS` passes the words as "$@". */
export function terminalWords(req: Request): Request {
  withWords.add(req);
  return req;
}
/** The gate's mark (NS-656): the path of one existing test file, given to the task that [support.X] alone names. */
function gateWords(req: Request): Request {
  withWords.add(req);
  return req;
}
/** The landing queue's mark: the names of the refs hs's own queue holds, given to the declared queue_support task. */
export function queueWords(req: Request): Request {
  withWords.add(req);
  return req;
}

export type Emit = (event: RunEvent) => void;

const TAIL = 20;
const FAIL_BLOCK = 20;
const FAIL_LINES = 200;
/** How far back a failure's error is looked for: comparing two long lists prints a page before its (fail) line. */
const FAIL_BACK = 400;
const TELLING = /^\s*(\w*[eE]rror: |(Expected|Received)\b|[-+] {2,}\S|at )/;
/** A failure's block, bounded: whole when short, else the lines that say what went wrong (NS-830). */
const blockOf = (lines: string[]): string[] => {
  if (lines.length <= FAIL_BLOCK) return lines;
  const told = lines.filter((l) => TELLING.test(l));
  return told.some((l) => /[eE]rror: /.test(l)) ? told.slice(0, FAIL_BLOCK) : lines.slice(-FAIL_BLOCK);
};

/** The revision, asked of git now: two processes, so a run context asks only when something reads it (NS-331). */
export function revisionNow(root: string): string {
  return memoized(root, "revision", () => {
    const rev = headOf(root);
    if (!rev) return "worktree";
    return statusPorcelain(root) ? `${rev}+dirty` : rev;
  });
}

export { headOf };

/** `git status --porcelain`, trimmed. Asked once per memoScope (NS-521). */
export function statusPorcelain(root: string): string {
  // Inside a report's scope the one `status -z` answers this too (the same paths, one process).
  if (inScope()) return statusLines(statusZ(root) ?? "").join("\n");
  return gitText(root, "status", "--porcelain") ?? "";
}

export interface ShellResult {
  exitCode: number;
  stdout: string;
  tail: string[];
  /** Every `(fail) …` line with the error block before it, bounded (NS-389): what bun test says went wrong, however far back. */
  fails?: string[];
  /** Set when the command ran past its timeout and its process group was killed. */
  timedOut?: string;
  /** stderr alone (NS-153): what usually says why ("diff: Operation not permitted"), not buried under stdout. */
  stderr?: string[];
  /**
   * How it ended, so a receipt never calls the environment a product failure (NS-267): ran and passed; failed;
   * timed out; killed by a signal; or refused by the sandbox (EPERM, operation not permitted).
   */
  outcome?: "passed" | "failed" | "timeout" | "signal" | "refused";
}

/** Why a check failed, in its own words: the stderr tail when there is one, else the combined tail (NS-153). */
export const why = (r: Pick<ShellResult, "tail" | "stderr">, n: number): string[] => (r.stderr?.length ? r.stderr : r.tail).slice(-n);

/** The words for an ending that is not a plain pass or fail, or undefined for those. */
export function endedBy(r: Pick<ShellResult, "outcome" | "timedOut">, signal?: string): string | undefined {
  if (r.outcome === "timeout") return r.timedOut ?? "timed out";
  if (r.outcome === "signal") return `killed by ${signal ?? "a signal"}, not a failing test`;
  if (r.outcome === "refused") return "refused by the sandbox (operation not permitted), not a failing test";
  return undefined;
}

const REFUSED = /\b(EPERM|EACCES)\b|operation not permitted|sandbox(-exec)? (denied|refused)/i;

/** How a finished command ended. */
export function outcomeOf(exitCode: number, tail: string[], timedOut?: string, signalCode?: string | null): NonNullable<ShellResult["outcome"]> {
  if (timedOut) return "timeout";
  if (exitCode === 0) return "passed";
  if (signalCode) return "signal";
  return tail.some((l) => REFUSED.test(l)) ? "refused" : "failed";
}

/** Seconds a repository command may run before its process group is killed (NS-173: a ratchet once hung 4h). */
export const DEFAULT_TIMEOUT = 1200;

/** Kills a process group; a command's children that outlive it would otherwise hold its pipes open. */
function killGroup(pid: number, signal: NodeJS.Signals = "SIGKILL") {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

/**
 * The process groups under a command, its own first. A command's children may start groups of their own (bun's parallel test workers each do), which
 * ending the command's group does not reach: eight test helpers once held this machine for hours after their suite was stopped (NS-671).
 */
export function groupsUnder(pid: number): number[] {
  const groups = new Set([pid]);
  try {
    const rows = Bun.spawnSync(["ps", "-axo", "pid=,ppid=,pgid="], { stdin: "ignore", stdout: "pipe", stderr: "ignore" }).stdout.toString().trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number) as [number, number, number]);
    const mine = rows.find(([p]) => p === process.pid)?.[2];
    const under = new Set([pid]);
    for (let n = 0; n !== under.size; ) {
      n = under.size;
      for (const [p, parent, group] of rows) if (under.has(parent) && !under.has(p)) (under.add(p), group > 1 && group !== mine && groups.add(group));
    }
  } catch {
    // No ps: the command's own group is all that is known.
  }
  return [...groups];
}

/**
 * Commands run in their own process group, so the terminal's Ctrl-C no longer reaches them. Forward it (and
 * SIGTERM) to every live group, exit if nobody else handles the signal, and kill what is left on exit.
 */
const live = new Map<number, number[]>();
let forwarding = false;
function track(pid: number) {
  live.set(pid, []);
  if (forwarding) return;
  forwarding = true;
  process.on("exit", () => {
    for (const [pid, groups] of live) for (const g of new Set([...groups, ...groupsUnder(pid)])) killGroup(g);
  });
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    const forward = () => {
      // Kept for the exit below: once the command is gone, nothing says which groups were its own.
      for (const pid of live.keys()) for (const g of live.set(pid, groupsUnder(pid)).get(pid)!) killGroup(g, sig);
      // Only this handler: keep the default behaviour of a signal, which is to exit.
      if (process.listenerCount(sig) === 1) process.exit(sig === "SIGINT" ? 130 : 143);
    };
    process.on(sig, forward);
  }
}

/**
 * Runs a repository-declared command in its own process group. Lines stream to `onLine`; the command is the
 * repository's own procedure. Past `timeout` seconds, on abort, or once the shell exits, the group is killed.
 */
export async function shell(
  command: Command,
  root: string,
  env: Record<string, string>,
  onLine?: (line: string, stream: "stdout" | "stderr") => void,
  signal?: AbortSignal,
  timeout = DEFAULT_TIMEOUT,
  args: string[] = [],
): Promise<ShellResult> {
  // NS-299: an argv array, or a string with no shell syntax, is spawned directly: no shell parses it.
  // Otherwise `sh -c CMD hs A B`: A and B are "$1" "$2" ("$@") inside CMD, passed as data, never parsed as shell.
  const form = commandForm(command);
  const spawn = (argv: string[]) => Bun.spawn(argv, { cwd: root, env: { ...process.env, ...taskOf(root), ...env, HAYSTACK_RUN_BY: String(process.pid) }, stdout: "pipe", stderr: "pipe", detached: true });
  const viaShell = (c: string) => ["sh", "-c", c, "hs", ...args];
  let proc: ReturnType<typeof spawn>;
  try {
    proc = spawn(form.form === "argv" ? form.argv : viaShell(form.command));
  } catch (e) {
    // A plain string that names no program (a function, an alias, a typo) behaved as the shell's "not found" before: keep that.
    if (form.form !== "argv") throw e;
    // An array names exactly one program: report it missing as the shell would (exit 127), never crash the run.
    proc = form.how === "plain string" ? spawn(viaShell(command as string)) : spawn(["sh", "-c", 'echo "$1: not found" >&2; exit 127', "hs", form.argv[0] ?? ""]);
  }
  track(proc.pid);
  void proc.exited.then(() => live.delete(proc.pid));
  let timedOut: string | undefined;
  const timer = setTimeout(() => {
    timedOut = `timed out after ${timeout}s`;
    abort();
  }, timeout * 1000);
  const abort = () => groupsUnder(proc.pid).forEach((g) => killGroup(g));
  signal?.addEventListener("abort", abort);
  if (signal?.aborted) abort();
  // A leftover child (e.g. a server a test left running) keeps the pipes open after the shell exits.
  void proc.exited.then(() => killGroup(proc.pid));
  const tail: string[] = [];
  const stderr: string[] = [];
  const fails: string[] = [];
  const block: string[] = [];
  let stdout = "";
  const pump = async (stream: ReadableStream<Uint8Array>, name: "stdout" | "stderr") => {
    const decoder = new TextDecoder();
    let buffered = "";
    const flush = (line: string) => {
      tail.push(line);
      if (tail.length > TAIL) tail.shift();
      if (name === "stderr" && line.trim() && stderr.push(line) > TAIL) stderr.shift();
      if (/^\s*\((pass|skip|todo)\)/.test(line)) block.length = 0;
      else if (/^\s*\(fail\)/.test(line)) {
        // The summary at the end repeats each (fail) line without its block: keep the first, fuller one.
        if (!fails.includes(line) && fails.length < FAIL_LINES) fails.push(...blockOf(block), line);
        block.length = 0;
      } else if (block.push(line) > FAIL_BACK) block.shift();
      onLine?.(line, name);
    };
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true });
      if (name === "stdout") stdout += text;
      buffered += text;
      let nl: number;
      while ((nl = buffered.indexOf("\n")) >= 0) {
        flush(buffered.slice(0, nl));
        buffered = buffered.slice(nl + 1);
      }
    }
    if (buffered) flush(buffered);
  };
  try {
    await Promise.all([pump(proc.stdout, "stdout"), pump(proc.stderr, "stderr")]);
    const exitCode = await proc.exited;
    if (timedOut && tail.push(timedOut) > TAIL) tail.shift();
    const sig = proc.signalCode == null ? undefined : String(proc.signalCode);
    const outcome = outcomeOf(exitCode, tail, timedOut, sig);
    const ended = endedBy({ outcome, timedOut }, sig);
    if (ended && !timedOut && tail.push(ended) > TAIL) tail.shift();
    return { exitCode, stdout, tail, timedOut, outcome, stderr, ...(fails.length ? { fails: fails.slice(0, FAIL_LINES) } : {}) };
  } finally {
    ranSomething();
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/**
 * Why a run did not pass, in its own words: the command's last lines, verify's failures, or the refusal.
 * Short enough for a receipt, a ledger line or a note (NS-180).
 */
export function whyFailed(outputs: unknown, lines = 3): string | undefined {
  const o = (outputs ?? {}) as { failures?: unknown[]; tail?: string[]; reason?: string };
  const text = o.tail?.length ? o.tail : Array.isArray(o.failures) ? o.failures.map((f) => (typeof f === "string" ? f : JSON.stringify(f))) : o.reason ? [o.reason] : [];
  const why = text.map((l) => l.trim()).filter(Boolean).slice(-lines).join(" · ").slice(0, 300);
  return why || undefined;
}

export interface PinResult {
  name: string;
  holds: boolean;
  description?: string;
  detail: string[];
  /** The proofs that do not hold (NS-942). */
  failed?: { spec: string; test: string; revision: string }[];
  cached?: boolean;
  /** With `cached`: why the kept result could stand in for a run (NS-298). */
  reused?: string;
  /** Why it could not run (a timeout, a signal, the sandbox): no verdict on the claim (evidence.ts). */
  error?: string;
  /** The command and inputs, or the proving files. */
  sources?: string[];
  /** How it was proved (NS-300): reference (declared and present, no recorded run), runner (it ran and passed) or provider (vouched). */
  proof?: "reference" | "runner" | "provider";
  /** Held by reference, with a recorded passing run only from another revision (NS-394): unknown to `pins:ran`, cause stale. */
  stale?: string;
}

/** Every entry, or only the one named. */
const named = <T>(entries: Record<string, T> | undefined, only?: string) =>
  Object.entries(entries ?? {}).filter(([name]) => !only || name === only);

/** The command's facts snapshot (facts.ts): providers run once, through the same shell as every check. */
export function factsOf(ctx: RunContext, fresh = false): Promise<Facts> {
  return hydrate(ctx, (command, timeout) => collector(ctx, `the provider command ${command}`, () => shell(command, ctx.root, {}, undefined, undefined, timeout)), !!ctx.fresh || fresh);
}

/** lint over the command's snapshot: a provider's items are this command's, so lint never waits on pins (NS-315). */
export async function lintFacts(ctx: RunContext) {
  const { lint } = await import("./lint.ts");
  const facts = ctx.config.provider ? await factsOf(ctx) : undefined;
  return facts?.providers.length ? lint(ctx.root, ctx.config, facts.provided, facts.atlas) : lint(ctx.root, ctx.config);
}

/** A command pin judged without running it: the cached result for these inputs, or a run recorded at this revision; else unknown. */
async function recordedPin(ctx: RunContext, name: string, pin: NonNullable<HaystackConfig["pin"]>[string]): Promise<PinResult> {
  const base = { name, description: pin.description, sources: [commandText(pin.command), ...(pin.inputs ?? [])], proof: "runner" as const };
  const kept = await recordedResult<{ holds: boolean; detail: string[]; error?: string }>(ctx, `pin:${name}`, pin.command, pin);
  if (kept && !kept.error) return { ...base, holds: kept.holds, detail: kept.detail, cached: true };
  const last = readings(ctx.root, { kind: "pin", name }).filter((r) => typeof r.holds === "boolean").at(-1);
  if (last && last.revision === ctx.revision) return { ...base, holds: last.holds!, detail: [`recorded ${since(last.at)} at this revision, not run now (this command only reads)`], cached: true };
  const refresh = pinNext({ name });
  return { ...base, holds: false, detail: [], error: last ? `not observed here: its last run was at ${last.revision.slice(0, 9)}, not this revision; \`${refresh}\` observes it` : notObserved(`pin ${name}`, refresh) };
}

export async function checkPins(ctx: RunContext, only?: string, run = false): Promise<PinResult[]> {
  const out: PinResult[] = [];
  if (run && observing(ctx)) collector(ctx, "the atlas pins' tests", () => undefined);
  for (const [name, pin] of named(ctx.config.pin, only)) {
    // A read judges a command pin by its recorded run (observation.ts); with none that applies it is unknown, naming `hs pins NAME --run`.
    if (observing(ctx)) {
      out.push(await recordedPin(ctx, name, pin));
      continue;
    }
    const { result, cached: hit, why: reused } = await cached(ctx, `pin:${name}`, pin.command, pin, async () => {
      const r = await collector(ctx, `pin ${name}`, () => shell(pin.command, ctx.root, {}, undefined, undefined, pin.timeout));
      const error = endedBy(r);
      return { holds: r.exitCode === 0 && !r.timedOut, detail: r.exitCode === 0 ? r.tail.slice(-5) : why(r, 5), ...(error ? { error } : {}) };
    });
    recordReading(ctx.root, { kind: "pin", name, at: new Date().toISOString(), revision: ctx.revision, holds: result.holds, cached: hit });
    out.push({ name, description: pin.description, ...result, cached: hit, ...(reused ? { reused } : {}), sources: [commandText(pin.command), ...(pin.inputs ?? [])], proof: "runner" });
  }
  // Atlas pins: executable docs, checked quasi-statically (`run` runs their tests first). The atlas is the command's
  // snapshot (facts.ts), so a projected atlas reads the same register every other requirement reads.
  const facts = await factsOf(ctx, run);
  const atlas = facts.atlas;
  const quarantine = ctx.config.pins?.quarantine;
  const atlasResults = run ? await runAtlasPins(ctx.root, atlas, ctx.revision, undefined, quarantine) : await checkAtlasPins(ctx.root, atlas, ctx.revision, quarantine);
  const files = (proofs: { file: string }[] | undefined) => [...new Set((proofs ?? []).map((p) => p.file))];
  const proved = new Map(atlasPins(atlas).map(({ pin }) => [pin.id, files(pin.proofs)]));
  for (const p of atlasResults.filter((p) => !only || p.name === only)) out.push({ name: p.name, description: p.claim, holds: p.holds, detail: p.detail, ...(p.failed ? { failed: p.failed } : {}), sources: proved.get(p.name) ?? [], proof: p.proof, ...(p.stale ? { stale: p.stale } : {}), ...(p.error ? { error: p.error } : {}) });
  // Provided pins (NS-270): the repository's own runner vouches for what hs cannot read; faults fail closed.
  if (facts.providers.length) {
    const { asPins } = await import("./providers.ts");
    const given = new Map(facts.providers.flatMap((r) => Object.entries(r.proofs)));
    const vouched = new Map([...given].map(([name, ps]) => [name, files(ps)] as const));
    // A provider says that a pin does not hold, not which of its proofs: with one, it is that one.
    const single = (p: { name: string; holds: boolean }) => (!p.holds && given.get(p.name)?.length === 1 ? { failed: given.get(p.name)!.map((x) => ({ spec: x.file, test: x.test, revision: ctx.revision })) } : {});
    for (const p of asPins(facts.providers).filter((p) => !only || p.name === only)) {
      const error = p.name.startsWith("provider:") ? p.detail.find(notRun) : undefined;
      out.push({ name: p.name, description: p.claim, holds: p.holds, detail: p.detail, ...single(p), sources: vouched.get(p.name) ?? [], proof: "provider", ...(error ? { error } : {}) });
    }
  }
  notePins(out);
  return out;
}

export interface MeasureResult {
  name: string;
  value?: number;
  unit?: string;
  description?: string;
  cached?: boolean;
  /** With `cached`: why the kept result could stand in for a run (NS-298). */
  reused?: string;
  previous?: number;
  /** When what it read was made, where the measure says (NS-795). */
  observed?: string;
  error?: string;
}

/** What a measure's kept result is filed under: one kept before it said whose time it has is not reused for one that does. */
export const measureId = (name: string, m: { observed?: string }) => `measure:${name}${m.observed ? `#${m.observed}` : ""}`;

/** Measures are watched, not judged: a reading, its unit, and the previous revision's value. */
export async function takeMeasures(ctx: RunContext, only?: string): Promise<MeasureResult[]> {
  const out: MeasureResult[] = [];
  for (const [name, measure] of named(ctx.config.measure, only)) {
    if (!measure.command) {
      out.push({ name, unit: measure.unit, description: measure.description, error: `no command in .haystack [measure.${name}]: command = "…" prints its number` });
      continue;
    }
    const history = series(readings(ctx.root, { kind: "measure", name })).filter((s) => s.revision !== ctx.revision);
    // A read uses the cached or recorded reading that applies to this revision; with none it says so, and names `hs measure NAME`.
    if (observing(ctx)) {
      const kept = await recordedResult<{ value?: number }>(ctx, measureId(name, measure), measure.command, measure);
      const last = readings(ctx.root, { kind: "measure", name }).filter((r) => typeof r.value === "number" && r.revision === ctx.revision).at(-1);
      const value = kept?.value ?? last?.value;
      out.push({ name, unit: measure.unit, description: measure.description, ...(value !== undefined ? { value, cached: true } : { error: notObserved(`measure ${name} at this revision`, `hs measure ${name}`) }), previous: history.at(-1)?.value });
      continue;
    }
    const { result, cached: hit, why: reused } = await cached(ctx, measureId(name, measure), measure.command, measure, async (): Promise<{ value?: number; observed?: string; error?: string }> => {
      const began = performance.now();
      const r = await collector(ctx, `measure ${name}`, () => shell(measure.command, ctx.root, {}, undefined, undefined, measure.timeout));
      keepMeasureTime(ctx.root, name, performance.now() - began);
      if (r.timedOut) return { error: r.timedOut };
      const value = lastNumber(r.stdout);
      if (value === undefined) return { error: why(r, 2).join(" ") || "command printed no number" };
      // Kept with the value, so that a reused reading keeps the time of what was read then (NS-795).
      const observed = measure.observed ? sourceTime(ctx.root, measure.observed).at : undefined;
      return { value, ...(observed ? { observed } : {}) };
    });
    if (result.value !== undefined) recordReading(ctx.root, { kind: "measure", name, at: new Date().toISOString(), revision: ctx.revision, value: result.value, cached: hit, ...(result.observed ? { observed: result.observed } : {}) });
    out.push({ name, unit: measure.unit, description: measure.description, ...result, cached: hit, ...(reused ? { reused } : {}), previous: history.at(-1)?.value });
  }
  return out;
}

/** observed: a held number hs reads but has no reading for (a source without a command, NS-209). */
export type RatchetStatus = "held" | "improved" | "regressed" | "unbaselined" | "error" | "observed";

export interface RatchetResult {
  name: string;
  status: RatchetStatus;
  compare: string;
  reading?: number;
  baseline?: number;
  description?: string;
  detail?: string;
  cached?: boolean;
  /** With `cached`: why the kept result could stand in for a run (NS-298). */
  reused?: string;
  /** A nonincreasing ratchet at zero: nothing it counts may exist, so any reading above zero fails. */
  existence?: boolean;
  /** The baseline file is gone but was committed (NS-390): the short sha that last had it. Never held, never re-adopted by --update. */
  lost?: string;
  /** NS-927: the committed baseline is not there and never was: judged against nothing, so an error, and --update may make it. */
  absent?: true;
  /** NS-927: said beside a judged reading that it is one to look at: its command exited above 1. */
  note?: string;
  /** A numeric ratchet a provider supplies (NS-333): the provider, and the file and line its held value lives in. */
  provider?: string;
  file?: string;
  line?: number;
  /** NS-472: a ratchet read from a support task that failed: the task, and the (fail) lines it kept (NS-389), so a regression names what broke. */
  failed?: { task: string; fails: string[] };
  /** Not measured: the task it is read from was not started (NS-836). The reading is the last one, of other files. */
  stale?: true;
  /** It is being measured, or is about to be, by a run in the background (NS-932). */
  later?: true;
}

/** Whether a support task has a pass that is kept, output and all, for the files as they are: what a ratchet can be read from without a run. */
async function keptPass(ctx: RunContext, name: string, needOutput = true): Promise<boolean> {
  const task = ctx.config.support![name]!;
  if (!task.cache_inputs?.length || ctx.fresh) return false;
  const { hit } = await passFor(ctx.root, name, task.command, task.cache_inputs, toolVersion().version, task);
  return !!hit && !(needOutput && hit.output === undefined);
}

/** Whether a task is left for its caller to run later (NS-932): it may take long, and what it finds can be kept for the next who asks. */
export async function putOff(ctx: RunContext, name: string, needOutput: boolean): Promise<boolean> {
  if (!ctx.wanted || !ctx.config.support![name]!.cache_inputs?.length) return false;
  const took = (await import("./later.ts")).lastTook(ctx.root, name);
  if ((took !== undefined && took < 5000) || (await keptPass(ctx, name, needOutput))) return false;
  ctx.wanted.add(name);
  return true;
}

/** A ratchet that reads a support task's output (NS-450): the task runs once in this gate run, the pattern's last match is the reading. */
async function readFromTask(ctx: RunContext, name: string, ratchet: Ratchet, base: { name: string; compare: string; description?: string }, tasks: RunContext): Promise<RatchetResult> {
  const fail = (detail: string): RatchetResult => ({ ...base, status: "error", detail });
  const task = ratchet.from!.replace(/^repo:/, "");
  if (!ctx.config.support?.[task]) return fail(`from = "${ratchet.from}": no support task named ${task}`);
  let re: RegExp;
  try {
    re = new RegExp(ratchet.pattern ?? "", "gm");
  } catch (e) {
    return fail(`pattern is not a regular expression: ${(e as Error).message}`);
  }
  if (!ratchet.pattern) return fail(`from = "${ratchet.from}" needs a pattern: a regular expression whose one capture group is the number`);
  const last = readings(ctx.root, { kind: "ratchet", name }).at(-1);
  if (ctx.wanted ? await putOff(ctx, task, true) : ctx.still && !(await keptPass(ctx, task))) {
    const was = last?.value === undefined ? "it was never read here" : `it was ${last.value} ${since(last.at)} at ${last.revision.slice(0, 9)}`;
    return { ...base, ...(last?.value === undefined ? {} : { reading: last.value }), baseline: await readBaseline(ctx.root, ratchet), status: "error", stale: true, detail: `${was}, and repo:${task} has not passed on these files${ctx.wanted ? "" : "; --run runs it"}`, ...(ctx.wanted ? { later: true as const } : {}) };
  }
  // Before running a task to read a number, say so, with how long it took last time (NS-482): whoever waits sees the dive coming. A script or an agent is told
  // once it has waited (NS-954): what is quick, or kept, leaves no line in its way.
  const { lastTook } = await import("./later.ts");
  const { span } = await import("./slots.ts");
  const took = lastTook(ctx.root, task);
  const say = () => console.error(`hs: running repo:${task} (${ctx.config.support![task]!.command}) to read ratchet ${name}${took ? `; it took ${span(took)} last time` : ""}${last ? `; last read ${since(last.at)}` : ""}`);
  const waited = tasks.tasks?.has(task) ? undefined : process.stderr.isTTY ? void say() : setTimeout(say, 1500);
  const r = await supportRun(tasks, task, `ratchet-${name}`, true).finally(() => clearTimeout(waited));
  const outputs = (r.receipt?.outputs ?? {}) as { reason?: string; tail?: string[] };
  if (r.receipt && (r.receipt.status === "refused" || r.receipt.status === "error" || r.receipt.status === "cancelled")) return fail(`repo:${task} did not run: ${outputs.reason ?? r.receipt.status}`);
  if (outputs.tail?.some((l) => /^timed out after/.test(l))) return fail(`repo:${task} ${outputs.tail.find((l) => /^timed out after/.test(l))}`);
  if (r.output === undefined) return fail(`repo:${task} kept no output to read`);
  const found = [...r.output.matchAll(re)].map((m) => Number(m[1] ?? m[0])).filter((n) => Number.isFinite(n));
  if (!found.length) return fail(`repo:${task} output has no match for /${ratchet.pattern}/ with a number in its capture group`);
  let reading = found.at(-1)!;
  for (const extra of ratchet.plus ?? []) {
    const more = [...r.output.matchAll(new RegExp(extra, "gm"))].map((m) => Number(m[1] ?? m[0])).filter((n) => Number.isFinite(n));
    reading += more.at(-1) ?? 0;
  }
  const baseline = await readBaseline(ctx.root, ratchet);
  // NS-656: a test that passed alone counts as it would have: each moves the reading back by one, never past the baseline.
  if (r.flakes && baseline !== undefined && judge(base.compare, reading, baseline) === "regressed")
    reading = reading < baseline ? Math.min(baseline, reading + r.flakes.length) : Math.max(baseline, reading - r.flakes.length);
  const kept = r.flakes ? undefined : (r.receipt?.outputs as { fails?: string[] } | undefined)?.fails?.filter((l) => /\(fail\)/.test(l));
  const failed = kept?.length ? { task: `repo:${task}`, fails: kept } : undefined;
  recordReading(ctx.root, { kind: "ratchet", name, at: new Date().toISOString(), revision: ctx.revision, value: reading, cached: !!r.hit });
  const lost = ratchet.baseline ? lostAt(ctx.root, ratchet.baseline) : undefined;
  if (lost) return { ...base, reading, status: "error", detail: `baseline lost: ${ratchet.baseline} was committed at ${lost}; restore it (git checkout ${lost} -- ${ratchet.baseline})`, lost };
  const existence = isExistence(base.compare, baseline) || undefined;
  return { ...base, reading, baseline, status: judge(base.compare, reading, baseline), cached: !!r.hit, existence, ...(failed ? { failed } : {}) };
}

function lastNumber(text: string): number | undefined {
  const all = text.match(/-?\d+(?:\.\d+)?/g);
  return all ? Number(all.at(-1)) : undefined;
}

export async function readBaseline(root: string, ratchet: Ratchet): Promise<number | undefined> {
  if (!ratchet.baseline) return undefined;
  const file = Bun.file(`${root}/${ratchet.baseline}`);
  if (!(await file.exists())) return undefined;
  const value = (await file.json()) as { value?: number };
  return typeof value.value === "number" ? value.value : undefined;
}

export function judge(compare: string, reading: number, baseline: number | undefined): RatchetStatus {
  if (baseline === undefined) return "unbaselined";
  if (reading === baseline) return "held";
  const down = compare.includes("nonincreasing");
  const better = down ? reading < baseline : reading > baseline;
  return better ? "improved" : "regressed";
}

/** A nonincreasing ratchet at zero can tighten no further: it now asserts absence. */
export const isExistence = (compare: string, baseline: number | undefined) => baseline === 0 && compare.includes("nonincreasing");

/**
 * A ratchet judged without running anything (run: false, NS-482): a command that only reads (hs stats, hs news, a
 * mission's targets) judges the last recorded reading and says how old it is; with none it is not observed, never run.
 */
async function recordedRatchet(ctx: RunContext, name: string, ratchet: Ratchet, base: { name: string; compare: string; description?: string }): Promise<RatchetResult> {
  const last = readings(ctx.root, { kind: "ratchet", name }).filter((r) => typeof r.value === "number").at(-1);
  const refresh = `hs ratchets ${name} --run`;
  if (!last) return { ...base, status: "error", detail: `not observed: this command only reads, and no reading of ${name} is recorded; \`${refresh}\` observes it` };
  const baseline = await readBaseline(ctx.root, ratchet);
  const at = last.revision === ctx.revision ? "at this revision" : `at ${last.revision.slice(0, 9)}`;
  return { ...base, reading: last.value, baseline, status: judge(base.compare, last.value!, baseline), cached: true, existence: isExistence(base.compare, baseline) || undefined, detail: `recorded ${since(last.at)} ${at}, not run now (this command only reads); \`${refresh}\` refreshes it` };
}

/** NS-927: with a baseline a count may exit as it likes. A first one is taken only from a command that answered: 0, or 1 as grep's "none". */
const noFirstReading = (exit: number | undefined, reading: number): string | undefined =>
  (exit ?? 0) > 1 ? `the command exited ${exit} and there is no baseline yet, so ${reading} is not taken as a first reading (0 and 1 are)` : undefined;

/** NS-927: tsc and the linters exit above 1 when they count something, so it stays a reading; a command that broke does too, so it is said. */
const exitNote = (name: string, exit: number | undefined, reading: number, baseline: number | undefined): { note?: string } =>
  (exit ?? 0) > 1 && baseline !== undefined ? { note: `ratchet ${name}: its command exited ${exit}; its ${reading} was taken as the reading` } : {};

/** NS-927: what a run says beside its verdict about the numbers it read: none of it fails, and none of it should pass unseen. */
export const ratchetNotes = (ratchets: RatchetResult[]): string[] =>
  ratchets.flatMap((r) => (r.status === "unbaselined" ? [`ratchet ${r.name} has no baseline yet, so ${r.reading} was judged against nothing: hs ratchets ${r.name} --update makes it`] : r.note ? [r.note] : []));

/** NS-927: a number with no baseline set, or a committed one that is not there, is read and judged against nothing: never a pass. */
function neverHeld(root: string, out: RatchetResult[], config: HaystackConfig): void {
  for (const r of out) {
    const ratchet = r.status === "unbaselined" ? config.ratchet?.[r.name] : undefined;
    if (!ratchet) continue;
    const unheld = noBaseline(r.name, ratchet);
    const gone = unheld ? undefined : goneBaseline(root, r.name, ratchet.baseline);
    if (unheld ?? gone) Object.assign(r, { status: "error", detail: unheld ?? gone, ...(gone ? { absent: true } : {}) });
  }
}

export async function measureRatchets(ctx: RunContext, only?: string): Promise<RatchetResult[]> {
  const out: RatchetResult[] = [];
  // Ratchets that read one task share its single run; outside a gate run the memo lives for this call only.
  const tasks: RunContext = ctx.tasks ? ctx : { ...ctx, tasks: new Map() };
  for (const [name, ratchet] of named(ctx.config.ratchet, only)) {
    const compare = ratchet.compare ?? "nonincreasing";
    const base: Pick<RatchetResult, "name" | "compare" | "description" | "reused"> = { name, compare, description: ratchet.description };
    const mistaken = mistakenDirection(ratchet);
    if (mistaken !== undefined) {
      out.push({ ...base, status: "error", detail: `"${mistaken}" is no direction: it is "nonincreasing" or "nondecreasing"` });
      continue;
    }
    if (ratchet.source) {
      // Held numbers the repository already keeps (NS-209): read as they are, each value judged on its own.
      const { freshness, heldResults } = await import("./held.ts");
      const text = await Bun.file(`${ctx.root}/${ratchet.source}`).text().catch(() => undefined);
      if (text === undefined) {
        out.push({ ...base, status: "error", detail: `${ratchet.source} does not exist` });
        continue;
      }
      let today: string | undefined;
      // A read holds the file's own numbers and does not run the command that reads today's.
      if (ratchet.command && !observing(ctx)) {
        const r = await collector(ctx, `ratchet ${name}'s command`, () => shell(ratchet.command!, ctx.root, {}, undefined, undefined, ratchet.timeout));
        if (r.timedOut || r.exitCode !== 0) {
          out.push({ ...base, status: "error", detail: endedBy(r) ?? why(r, 2).join(" ") });
          continue;
        }
        today = r.stdout;
      }
      const results = heldResults(name, { ...ratchet, source: ratchet.source }, text, today, freshness(ctx.root, ratchet.source));
      for (const h of results) if (h.reading !== undefined) recordReading(ctx.root, { kind: "ratchet", name: h.name, at: new Date().toISOString(), revision: ctx.revision, value: h.reading, cached: false });
      out.push(...results);
      continue;
    }
    // A command that only reads runs nothing: it judges what was last recorded (NS-482).
    if (observing(ctx) && (ratchet.from || ratchet.command)) {
      out.push(await recordedRatchet(ctx, name, ratchet, base));
      continue;
    }
    if (ratchet.from) {
      out.push(await readFromTask(ctx, name, ratchet, base, tasks));
      continue;
    }
    if (!ratchet.command) {
      out.push({ ...base, status: "error", detail: "a ratchet needs a command, a source of held numbers, or a support task to read (from)" });
      continue;
    }
    const command = ratchet.command;
    const { result, cached: hit, why: reused } = await cached(ctx, `ratchet:${name}`, command, ratchet, async (): Promise<{ error?: string; reading?: number; exit?: number }> => {
      const r = await collector(ctx, `ratchet ${name}`, () => shell(command, ctx.root, {}, undefined, undefined, ratchet.timeout));
      if (r.timedOut) return { error: r.timedOut };
      const reading = lastNumber(r.stdout);
      if (r.exitCode !== 0 && reading === undefined) return { error: why(r, 3).join("\n") };
      // A reading from a run the sandbox refused or a signal cut short is not a reading of the product.
      if (r.outcome === "refused" || r.outcome === "signal") return { error: endedBy(r)! };
      if (reading === undefined) return { error: "command printed no number" };
      return { reading, ...(r.exitCode ? { exit: r.exitCode } : {}) };
    });
    if (reused) base.reused = reused;
    if (result.reading === undefined) {
      out.push({ ...base, status: "error", detail: result.error, cached: hit });
      continue;
    }
    const lost = ratchet.baseline ? lostAt(ctx.root, ratchet.baseline) : undefined;
    const baseline = await readBaseline(ctx.root, ratchet);
    const unanswered = baseline === undefined && !lost ? noFirstReading(result.exit, result.reading) : undefined;
    if (!unanswered) recordReading(ctx.root, { kind: "ratchet", name, at: new Date().toISOString(), revision: ctx.revision, value: result.reading, cached: hit });
    const refused = lost ? `baseline lost: ${ratchet.baseline} was committed at ${lost}; restore it (git checkout ${lost} -- ${ratchet.baseline})` : unanswered;
    if (refused) out.push({ ...base, ...(lost ? { reading: result.reading, lost } : {}), status: "error", detail: refused, cached: hit });
    else out.push({ ...base, reading: result.reading, baseline, status: judge(compare, result.reading, baseline), cached: hit, existence: isExistence(compare, baseline) || undefined, ...exitNote(name, result.exit, result.reading, baseline) });
  }
  neverHeld(ctx.root, out, ctx.config);
  if (!only) out.push(...(await providedRatchets(ctx)));
  noteRatchets(out);
  for (const note of ratchetNotes(out)) ctx.said?.add(note);
  return out;
}

/**
 * The numeric ratchets providers supply (NS-333), judged as .haystack ratchets are and named `PROVIDER/NAME`. Fail
 * closed: one a provider gave before and omits, or whose provider errored, is an error, never held. A glob in `only`
 * picks several; an exact `provider/name` a declared provider does not give is an error too.
 */
export async function providedRatchets(ctx: RunContext, only?: string): Promise<RatchetResult[]> {
  if (!ctx.config.provider) return [];
  const { providersOf } = await import("./providers.ts");
  const facts = await factsOf(ctx);
  const wanted = (full: string) => !only || full === only || new Bun.Glob(only).match(full);
  const out: RatchetResult[] = [];
  for (const r of facts.providers) {
    for (const x of r.ratchets ?? []) {
      const name = `${r.provider}/${x.name}`;
      if (!wanted(name)) continue;
      const compare = x.direction === "lower" ? "nonincreasing" : "nondecreasing";
      recordReading(ctx.root, { kind: "ratchet", name, at: new Date().toISOString(), revision: ctx.revision, value: x.value, cached: false });
      out.push({ name, provider: r.provider, file: x.file, line: x.line, compare, reading: x.value, baseline: x.held, status: judge(compare, x.value, x.held), existence: isExistence(compare, x.held) || undefined });
    }
    for (const [n, why] of Object.entries(r.ratchetErrors ?? {})) {
      const name = `${r.provider}/${n}`;
      if (wanted(name)) out.push({ name, provider: r.provider, compare: "", status: "error", detail: `provider ${r.provider}: ${why}` });
    }
  }
  const exact = only && /^[^*?[{]+\/[^*?[{]+$/.test(only) ? only : undefined;
  if (exact && !out.length) {
    const [p, ...n] = exact.split("/");
    if (providersOf(ctx.config).some(([name]) => name === p)) out.push({ name: exact, provider: p, compare: "", status: "error", detail: `provider ${p} does not give a ratchet ${n.join("/")}` });
  }
  noteRatchets(out);
  return out;
}

/**
 * Ratchets whose reading has moved well past their baseline the good way (by a tenth, and by more than one): the
 * gain is not held, so that much could be lost again with every gate still green. Each says how to hold it.
 */
export function drifted(ratchets: RatchetResult[]): string[] {
  return ratchets
    .filter((r) => r.status === "improved" && r.baseline !== undefined && r.reading !== undefined && Math.abs(r.reading - r.baseline) > Math.max(1, Math.abs(r.baseline) * 0.1))
    .map((r) => `ratchet ${r.name} is at ${r.reading} but holds only ${r.baseline}: that gain could be lost unnoticed; hs ratchets --update holds it`);
}

/** Writes improved or missing baselines. Never loosens one. */
export async function tightenRatchets(ctx: RunContext, only?: string, adopt = false): Promise<string[]> {
  ctx = entering(ctx);
  const changed: string[] = [];
  // NS-701: measured before anything is written. A census or a baseline is among the files a suite reads, so writing one first threw away the pass
  // the landing had just earned on this very tree, and ran the whole suite again for a number already known.
  const measured = await measureRatchets(ctx, only);
  // A provider's census only grows here (NS-316): new IDs are added; one that disappeared stays, and keeps failing,
  // until a person removes it from the file.
  if (!only && ctx.config.provider) {
    const { grownCensus } = await import("./providers.ts");
    for (const r of (await factsOf(ctx)).providers) {
      const path = ctx.config.provider[r.provider]?.census;
      const grown = path && !r.faults.some((f) => f.includes(" exited ") || f.includes("timed out")) ? grownCensus(ctx.root, path, r) : undefined;
      if (!grown) continue;
      await Bun.write(`${ctx.root}/${path}`, `${JSON.stringify(grown.census, null, 2)}\n`);
      changed.push(`census ${r.provider}: +${grown.added} (${path})`);
    }
  }
  // The census of Markdown identities (NS-391) grows the same way: new IDs are added, a vanished one stays and keeps failing.
  const identityCensus = ctx.config.register?.census;
  if (!only && identityCensus) {
    const { identities } = await lintFacts(ctx);
    const { grownIdentities } = await import("./identities.ts");
    const grown = identities ? grownIdentities(ctx.root, identityCensus, identities) : undefined;
    if (grown) {
      await Bun.write(`${ctx.root}/${identityCensus}`, `${JSON.stringify(grown.census, null, 2)}\n`);
      changed.push(`census identities: +${grown.added} (${identityCensus})`);
    }
  }
  if (!only) changed.push(...(await tightenProvided(ctx)));
  for (const r of measured) {
    const ratchet = ctx.config.ratchet?.[r.name];
    if (ratchet?.baseline && r.reading === undefined && r.status === "error" && !existsSync(`${ctx.root}/${ratchet.baseline}`)) changed.push(`${r.name}: no first baseline written: ${r.detail}`);
    if (!ratchet?.baseline || r.reading === undefined) continue;
    if (r.lost) {
      if (!adopt) {
        changed.push(`${r.name}: lost, not new: restore it (git checkout ${r.lost} -- ${ratchet.baseline}), or adopt a new baseline explicitly with hs ratchets ${r.name} --adopt`);
        continue;
      }
      await Bun.write(`${ctx.root}/${ratchet.baseline}`, `${JSON.stringify({ value: r.reading }, null, 2)}\n`);
      changed.push(`${r.name}: replaced a lost baseline (${ratchet.baseline}, committed at ${r.lost}) → ${r.reading}`);
      continue;
    }
    if (r.status === "improved" || r.status === "unbaselined" || r.absent) {
      await Bun.write(`${ctx.root}/${ratchet.baseline}`, `${JSON.stringify({ value: r.reading }, null, 2)}\n`);
      const zero = isExistence(r.compare, r.reading) ? " (now an existence test)" : "";
      changed.push(`${r.name}: ${r.baseline ?? "none"} → ${r.reading}${zero}`);
    }
  }
  return changed;
}

/**
 * Tightens the numeric ratchets providers supply (NS-333). A provider that declares `tighten` is asked, by that one
 * named command, to write the better values; hs checks the files stay inside the repository, runs the provider again,
 * and puts every file back unless each asked value now reads as held and no other held value got looser. Without
 * `tighten`, it says which file and line to change. A value that did not improve is never offered: nothing loosens.
 */
async function tightenProvided(ctx: RunContext): Promise<string[]> {
  const out: string[] = [];
  const { readManifest } = await import("./providers.ts");
  const better = (await providedRatchets(ctx)).filter((r) => r.status === "improved" && r.provider);
  for (const [provider, p] of Object.entries(ctx.config.provider ?? {})) {
    const mine = better.filter((r) => r.provider === provider);
    if (!mine.length) continue;
    const ask = mine.map((r) => ({ name: r.name.slice(provider.length + 1), to: r.reading!, held: r.baseline!, direction: r.compare === "nonincreasing" ? "lower" : "higher", file: r.file, line: r.line }));
    const manual = (why: string) => mine.map((r) => `${r.name}: ${r.baseline} → ${r.reading}: change ${r.file}:${r.line} by hand (${why})`);
    if (!p.tighten) {
      out.push(...manual(`provider ${provider} declares no tighten command`));
      continue;
    }
    const r = await shell(p.tighten, ctx.root, { HAYSTACK_REQUEST: JSON.stringify({ schema: 1, op: "tighten", ratchets: ask }) }, undefined, undefined, p.timeout);
    let answer: { schema?: unknown; files?: unknown; error?: unknown } = {};
    try {
      answer = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
    } catch {}
    const refuse = (why: string) => out.push(...mine.map((x) => `${x.name}: not tightened: ${why}; change ${x.file}:${x.line} by hand`));
    if (r.timedOut || r.exitCode !== 0) {
      refuse(`provider ${provider}'s tighten ${r.timedOut ?? `exited ${r.exitCode}`}`);
      continue;
    }
    if (answer.schema !== 1 || !Array.isArray(answer.files) || !answer.files.length) {
      refuse(typeof answer.error === "string" ? `provider ${provider} refused: ${answer.error}` : `provider ${provider}'s tighten gave no schema-1 files`);
      continue;
    }
    const { isAbsolute, normalize } = await import("node:path");
    const files = (answer.files as { path?: unknown; next?: unknown }[]).map((f) => ({ path: normalize(String(f.path ?? "")), next: f.next }));
    const bad = files.find((f) => !f.path || f.path === "." || isAbsolute(f.path) || f.path.startsWith("..") || /^(\.git|\.haystack)(\/|$)/.test(f.path) || typeof f.next !== "string");
    if (bad) {
      refuse(`provider ${provider} may not write ${bad.path || "a file with no path"}`);
      continue;
    }
    const was = await Promise.all(files.map(async (f) => ({ path: f.path, text: await Bun.file(`${ctx.root}/${f.path}`).text().catch(() => undefined) })));
    for (const f of files) await Bun.write(`${ctx.root}/${f.path}`, f.next as string);
    // Read it back: the provider, run again, must hold each asked value, and no held value may be looser than it was.
    const undo = async () => {
      for (const w of was) {
        if (w.text === undefined) await Bun.file(`${ctx.root}/${w.path}`).delete().catch(() => {});
        else await Bun.write(`${ctx.root}/${w.path}`, w.text);
      }
    };
    const again = await shell(p.command ?? "", ctx.root, {}, undefined, undefined, p.timeout);
    const read = again.exitCode === 0 && !again.timedOut ? readManifest(provider, again.stdout, ctx.revision) : undefined;
    const now = new Map((read?.ratchets ?? []).map((x) => [x.name, x]));
    const wasHeld = new Map(((await providedRatchets(ctx)).filter((x) => x.provider === provider)).map((x) => [x.name.slice(provider.length + 1), x]));
    const problem = !read || read.faults.length
      ? "the provider no longer reads cleanly after the change"
      : ask.map((a) => (now.get(a.name)?.held === a.to ? "" : `${a.name} reads ${now.get(a.name)?.held ?? "nothing"}, not ${a.to}`)).find(Boolean) ??
        [...wasHeld].map(([n, w]) => {
          const h = now.get(n)?.held;
          return h === undefined ? `${n} went missing` : (w.compare === "nonincreasing" ? h > w.baseline! : h < w.baseline!) ? `${n} got looser (${w.baseline} → ${h})` : "";
        }).find(Boolean);
    if (problem) {
      await undo();
      refuse(`${problem}; the files were put back`);
      continue;
    }
    out.push(...mine.map((x) => `${x.name}: ${x.baseline} → ${x.reading} (${x.file}:${x.line}, by provider ${provider})`));
  }
  return out;
}

export interface Verification {
  dimensions: { register: number; pins: number; ratchets: number; boundaries: number };
  failures: string[];
  stats: Record<string, number>;
  /** The readings behind the verdict, so a receipt can answer "what was it?" later. */
  ratchets: RatchetResult[];
  pins: { name: string; holds: boolean }[];
  /** Open P0/P1 items: what a project watch should not let go quiet. */
  attention: { id: string; what: string; kind: string; pri: string; source: string }[];
  /** Said, not failed: IDs a provider added that its census does not hold yet. */
  notices: string[];
  /** Each provider this run asked: how long its command took, or that its kept answer was reused (NS-694). */
  providers?: { name: string; ms?: number; reused?: boolean }[];
  /** What was observed and what was judged of it, kept apart (evidence.ts, NS-296). */
  evidence: Envelope;
  /** The smallest commands that would move what does not hold (NS-324). */
  next: string[];
}

/** A pin's failure in words; a provider's fault says what went wrong (a missing ID, a summary that disagrees). */
export const pinReason = (p: PinResult) => p.error ? `${p.name} was not judged: ${p.error}` : `${p.name} does not hold${p.name.startsWith("provider:") && p.detail?.length ? `: ${p.detail.join("; ")}` : ""}`;

/**
 * The one judgment of a ratchet reading (NS-399): regressed fails, could-not-measure is unknown, everything else holds.
 * ratchetsVerdict (verify, gates), `hs measure`, `hs ratchets` and `hs ratchets NAME --run` all read it; none picks its own words.
 */
export const ratchetOutcome = (r: Pick<RatchetResult, "status">): Outcome => (r.status === "regressed" ? "fails" : r.status === "error" ? "unknown" : "holds");

/** A reading with its verdict word, for --json and receipts (added beside the old fields, never in place of them). */
export const withVerdict = <T extends Pick<RatchetResult, "status">>(r: T): T & { verdict: Outcome } => ({ ...r, verdict: ratchetOutcome(r) });

/** The glyph for a reading: ✓ only for a value hs read and judged to hold; · for a held value no command read (observed); ✗ fails; ? unknown. */
export const ratchetMark = (r: Pick<RatchetResult, "status">): string => (r.status === "observed" ? "·" : { holds: "✓", fails: "✗", unknown: "?" }[ratchetOutcome(r)]);

/** The outcome over several readings, as a gate would judge them (the worst: fails, then unknown, then holds). */
export const ratchetsOutcome = (rs: Pick<RatchetResult, "status">[]): Outcome => envelopeOutcome(rs.map((r) => ({ outcome: ratchetOutcome(r) })));

/** A ratchet's failure in words, or undefined when it held. */
export const ratchetReason = (r: RatchetResult): string | undefined => {
  // NS-472: a number read from a task that failed names the task's (fail) lines, not only the count.
  const lines = r.failed?.fails ?? [];
  const named = r.failed ? `; ${r.failed.task} failed: ${lines.slice(0, 5).map((l) => l.trim()).join(" | ")}${lines.length > 5 ? ` (+${lines.length - 5} more)` : ""}` : "";
  return r.status === "error"
    ? r.stale ? `${r.name} was not measured: ${r.detail}` : `${r.name} could not be measured (${r.detail || "it printed nothing"})`
    : r.status !== "regressed"
      ? undefined
      : r.existence
        ? `${r.name} must stay at zero; found ${r.reading}${named}`
        : `${r.name} regressed ${r.baseline} → ${r.reading} (${r.compare})${r.file ? `; held at ${r.file}:${r.line} by provider ${r.provider}` : ""}${named}`;
};

/** The smallest command that re-runs one pin: its capability's proofs, its own command, or the provider. A pin a provider vouches for is opened: that says what proves it (NS-805). */
export const pinNext = (p: Pick<PinResult, "name" | "proof">): string =>
  p.proof === "provider" ? `hs pins ${p.name}` : p.name.startsWith("provider:") ? "hs verify" : p.name.includes("/") ? `hs validate ${p.name.slice(0, p.name.lastIndexOf("/"))}` : `hs pins ${p.name} --run --fresh`;

/** The next steps for one pin: a provider's census disappearance says restore or retire (NS-480), else `pinNext`. */
export function pinNexts(p: Pick<PinResult, "name" | "proof"> & { detail?: string[] }): string[] {
  const gone = p.name.startsWith("provider:") ? (p.detail ?? []).map(censusGone).find(Boolean) : undefined;
  return gone ? censusNext(gone) : [pinNext(p)];
}

/**
 * The observations a set of pins gives, and the verdict over them: a pin that could not run is unknown, not false.
 * A pin held by reference alone (declared and present, never run) holds as the ontology defines (quasi-statically) and
 * says so in its observation; `ran` asks for more (the gate rule "pins:ran", NS-392): each such pin is unknown, cause "never run".
 */
export function pinsVerdict(rule: string, pins: PinResult[], revision: string, at: string, prefix = "", ran = false) {
  const neverRun = (p: PinResult) => ran && p.holds && p.proof === "reference";
  const observations = pins.map((p) => ({ ...pinObservation(p, revision, at), ...(neverRun(p) ? { cause: p.stale ? ("stale" as const) : ("never run" as const) } : {}) }));
  const bad = pins.filter((p) => !p.holds);
  const verdict = verdictOf(
    rule,
    observations,
    bad.filter((p) => !p.error).map((p) => prefix + pinReason(p)),
    [...bad.filter((p) => p.error).map((p) => prefix + pinReason(p)), ...pins.filter(neverRun).map((p) => `${prefix}${p.name} ${p.stale ? `has a stale run: ${p.stale}` : "was never run: it holds by reference only, no recorded run"}`)],
    [...bad.flatMap(pinNexts), ...pins.filter(neverRun).map(pinNext)],
  );
  const failed = bad.flatMap((p) => p.failed ?? []).map((f) => ({ rule, ...f }));
  return { observations, verdict: failed.length ? { ...verdict, failed } : verdict };
}

export function ratchetsVerdict(rule: string, ratchets: RatchetResult[], config: HaystackConfig, revision: string, at: string, prefix = "") {
  const observations = ratchets.map((r) => {
    const c = config.ratchet?.[r.name];
    return ratchetObservation({ ...r, sources: c ? [c.command, c.from ? `${c.from} /${[c.pattern, ...(c.plus ?? [])].join("/ + /")}/` : undefined, c.baseline, ...(c.inputs ?? [])].filter((x): x is string => !!x) : r.file ? [r.file] : [] }, revision, at);
  });
  const fails = ratchets.filter((r) => ratchetOutcome(r) === "fails").map((r) => prefix + ratchetReason(r)!);
  const unknown = ratchets.filter((r) => ratchetOutcome(r) === "unknown").map((r) => prefix + ratchetReason(r)!);
  const next = ratchets.filter((r) => r.status === "regressed" || r.status === "error").map((r) => (r.provider || r.later ? "hs verify" : `hs ratchets ${r.name} --run${r.status === "error" ? " --fresh" : ""}`));
  // A held value with no command is the repository's own to gate, not an hs ratchet (NS-392): observed beside the verdict, never counted in it.
  return { observations, verdict: verdictOf(rule, observations.filter((o) => o.cause !== "unread"), fails, unknown, next) };
}

/** Each provider as observed for this command: what it gave, from which inputs, run or reused. */
export const providerObservations = (facts: Facts, config: HaystackConfig): Observation[] =>
  facts.providers.map((p) => providerObservation(p, config.provider?.[p.provider]?.inputs ?? [], facts.outputs.find((o) => o.name === p.provider)?.reused));

/** What lint saw: its counts, read from the register's sources and the atlas. */
export const lintObservation = (ctx: RunContext, r: { errors: unknown[]; warnings: unknown[] }, at: string): Observation => ({
  id: "lint",
  value: { errors: r.errors.length, warnings: r.warnings.length },
  sources: [...(ctx.config.register?.sources ?? []), ...(ctx.config.atlas?.source ? [ctx.config.atlas.source] : [])],
  revision: ctx.revision,
  at,
  execution: "ran",
});

/**
 * The register as this command read it (NS-695): every configured source with how much of it was read, and for a provider which result
 * its rows came from. Every rule over the register cites this one observation, so "no open P0" says over what it was established.
 */
export function registerObservation(ctx: RunContext, facts: Facts, at: string): Observation {
  const { items, faults, partial } = facts.register;
  const count = new Map<string, number>();
  for (const i of items) count.set(i.source, (count.get(i.source) ?? 0) + 1);
  const sources = expandSources(ctx.root, ctx.config.register?.sources).map((source) => {
    const n = count.get(source) ?? 0;
    if (source.startsWith("provider:")) {
      const p = facts.providers.find((x) => `provider:${x.provider}` === source);
      return { source, items: n, read: p?.items && !p.faults.length ? "whole" : "not read", ...(p ? { result: { revision: p.revision, at: p.at, ...(p.input ? { input: p.input } : {}) } } : {}) };
    }
    const lost = partial.find((x) => x.source === source);
    return { source, items: n, read: lost ? "not read" : existsSync(`${ctx.root}/${source}`) ? "whole" : "never written", ...(lost ? { why: lost.why } : {}) };
  });
  const whole = !faults.length && !partial.length && sources.every((s) => s.read !== "not read");
  return { id: "register", value: { items: items.length, coverage: whole ? "whole" : "partial", sources, ...(faults.length ? { faults } : {}) }, sources: sources.map((s) => s.source), revision: ctx.revision, at, execution: "ran" };
}

/** Boundaries: an import that crosses a line not in the baseline, or a knot of files that grew. All, or the one named. */
export async function boundariesVerdict(ctx: RunContext, rule: string, at: string, prefix = "", only?: string) {
  const { checkBoundary, freshOf } = await import("./boundaries.ts");
  const observations: Observation[] = [];
  const fails: string[] = [];
  for (const [name, b] of named(ctx.config.boundary, only)) {
    const r = await checkBoundary(ctx.root, name, b);
    observations.push({ id: `boundary:${name}`, value: { fresh: r.fresh.length, knot: r.knot.size }, sources: [...Object.values(b.modules ?? {}).flat(), ...(b.baseline ? [b.baseline] : [])], revision: ctx.revision, at, execution: "ran" });
    const { crossed, circling, stray } = freshOf(r);
    for (const n of r.nothing) fails.push(`${prefix}${name}: ${n} (hs boundaries ${name})`);
    for (const v of crossed) fails.push(`${prefix}${name}: ${v} crosses a line (hs boundaries ${name})`);
    // A whole new folder may be in none: one line, and the first few (NS-866).
    if (stray.length) fails.push(`${prefix}${name}: ${stray.length === 1 ? `${stray[0]} is` : `${stray.length} files are`} in no module${stray.length > 1 ? `: ${stray.slice(0, 3).join(", ")}${stray.length > 3 ? ", …" : ""}` : ""} (hs boundaries ${name})`);
    // Allowed imports a cycle has caught are one line: naming hundreds hid the one that made it (NS-793). hsr says the same (crates/hsr/src/boundaries.rs).
    if (circling.length) fails.push(`${prefix}${name}: ${circling.length} allowed import${circling.length === 1 ? " is" : "s are"} now part of a cycle of modules (hs boundaries ${name})`);
    if (r.knot.baseline !== undefined && r.knot.size > r.knot.baseline) fails.push(`${prefix}${name}: a knot of ${r.knot.size} files import each other (baseline ${r.knot.baseline})`);
  }
  return { observations, verdict: verdictOf(rule, observations, fails, [], observations.filter((o) => fails.some((f) => f.startsWith(`${prefix}${o.id.slice("boundary:".length)}:`))).map((o) => `hs boundaries ${o.id.slice("boundary:".length)}`)) };
}

/** The one line for IDs the identity census (NS-391) does not hold yet; nothing when no census is set or nothing is new. */
export async function censusNotice(ctx: RunContext): Promise<string | undefined> {
  const path = ctx.config.register?.census;
  if (!path) return undefined;
  // From the identity sets, not from a lint (NS-605): the register's IDs and the atlas's, judged against the census file.
  // The snapshot is the command's own (a read's never starts a provider), so this runs nothing.
  const facts = await factsOf(ctx);
  const source = ctx.config.atlas?.source;
  const atlasFile = source && !source.startsWith("provider:") ? source : undefined;
  const { allCapabilities } = await import("./atlas.ts");
  const { judgeIdentities } = await import("./identities.ts");
  const now = { items: facts.register.items.map((i) => i.id), capabilities: atlasFile ? [...allCapabilities(facts.atlas).keys()] : [], pins: atlasFile ? atlasPins(facts.atlas).map((p) => p.pin.id) : [] };
  return judgeIdentities(ctx.root, path, now, {}).warnings[0];
}

/** What a project watch reads beside the verdict: open P0/P1 items, and IDs a provider added that its census lacks. */
export async function watchList(ctx: RunContext): Promise<Pick<Verification, "attention" | "notices" | "providers">> {
  const facts = await factsOf(ctx);
  const census = await censusNotice(ctx);
  return {
    // NS-694: what each provider's command took, so its time is not taken for hs's.
    ...(facts.outputs.length ? { providers: facts.outputs.map((o) => ({ name: o.name, ...(o.reused ? { reused: true } : { ms: o.ms ?? 0 }) })) } : {}),
    attention: openWork(facts.register.items)
      .filter((i) => /^P[01]$/i.test(i.pri))
      .map((i) => ({ id: i.id, what: i.what, kind: i.kind, pri: i.pri, source: `${i.source}:${i.line}` })),
    notices: facts.providers
      .filter((p) => ctx.config.provider?.[p.provider]?.census && (p.added?.items.length || p.added?.pins.length))
      .map((p) => `provider ${p.provider}: ${p.added!.items.length} items and ${p.added!.pins.length} pins are not in its census yet; hs ratchets --update adds them`)
      .concat(census ? [census] : []),
  };
}

/** Gold: one verdict citing its silver facts. Nothing here is written back. */
export async function verify(ctx: RunContext): Promise<Verification> {
  ctx = entering(ctx);
  // Sequential: checks share the cache file and may share the machine. One snapshot first: every dimension reads it.
  const facts = await factsOf(ctx);
  const at = new Date().toISOString();
  const register = facts.register;
  const pins = await checkPins(ctx);
  const ratchets = await measureRatchets(ctx);
  // The register dimension is lint's errors: whatever would stop a downstream tool reading it.
  const { lint } = await import("./lint.ts");
  const linted = facts.providers.length ? await lint(ctx.root, ctx.config, facts.provided, facts.atlas) : await lint(ctx.root, ctx.config);
  const lintSeen = lintObservation(ctx, linted, at);
  const providerSeen = providerObservations(facts, ctx.config);
  const registerV = verdictOf("register", [lintSeen, ...providerSeen], linted.errors.map((i) => `register: ${i.where}: ${i.message}`), [], ["hs lint"]);
  const pinsV = pinsVerdict("pins", pins, ctx.revision, at, "pin: ");
  const ratchetsV = ratchetsVerdict("ratchets", ratchets, ctx.config, ctx.revision, at, "ratchet: ");
  const { observations: boundarySeen, verdict: boundariesV } = await boundariesVerdict(ctx, "boundaries", at, "boundary: ");
  const unread = ratchets.filter((r) => r.status === "observed");
  // NS-927: said, not failed: what is declared and not there yet, so that a pass is not read as having judged it.
  const notYet = [
    ...ratchetNotes(ratchets),
    ...linted.warnings.filter((w) => w.rule === "missing-source" && !w.where.startsWith("provider:")).map((w) => `${w.where}: ${w.message}`),
  ];
  const evidence = envelope(ctx.revision, [lintSeen, ...providerSeen, ...pinsV.observations, ...ratchetsV.observations, ...boundarySeen], [registerV, pinsV.verdict, ratchetsV.verdict, boundariesV], at);
  const failures = reasons(evidence);
  keepEvidence(ctx.root, "verify", evidence);
  // Work items, not initiatives; and defects means defects and friction (NS-148).
  const work = register.items.filter(isWork);
  const open = openWork(register.items);
  // The verify verdict passed over this snapshot: it accepts it (facts.ts). A failed one leaves the last accepted.
  acceptSnapshot(ctx.root, facts, "verify", envelopeOutcome(evidence.verdicts));
  return {
    dimensions: { register: registerV.explanation.length, pins: pinsV.verdict.explanation.length, ratchets: ratchetsV.verdict.explanation.length, boundaries: boundariesV.explanation.length },
    failures,
    stats: {
      items: work.length,
      open: open.length,
      openDefects: open.filter(isDefect).length,
      pins: pins.length,
      ratchets: ratchets.length,
    },
    ratchets,
    pins: pins.map((p) => ({ name: p.name, holds: p.holds })),
    ...(await watchList(ctx).then((w) => ({ ...w, notices: [...w.notices, ...notYet, ...(unread.length ? [`${unread.length} held value${unread.length === 1 ? "" : "s"} unread by hs (the repository's own tools hold ${unread.length === 1 ? "it" : "them"}): add command = "…" to its [ratchet] to gate ${unread.length === 1 ? "it" : "them"}`] : [])] }))),
    evidence,
    next: nextSteps(evidence),
  };
}

/** The receipt status of an envelope's outcome, from the one outcome table (evidence.ts, NS-393). `floor`: a status to keep when the envelope holds but the run still failed. */
export function statusOf(e: Envelope, floor?: RunStatus): RunStatus {
  const status = outcomeRow(envelopeOutcome(e.verdicts), e.verdicts.flatMap((v) => v.causes ?? [])).status;
  return status === "passed" && floor ? floor : status;
}

function env(req: Request, capability: Capability, ctx: RunContext): Record<string, string> {
  const out: Record<string, string> = {
    HAYSTACK_ROOT: ctx.root,
    HAYSTACK_RUN: req.run,
    HAYSTACK_CAPABILITY: capability.name,
    HAYSTACK_REVISION: ctx.revision,
  };
  for (const [k, v] of Object.entries(req.inputs ?? {})) out[`HAYSTACK_INPUT_${k.toUpperCase()}`] = v;
  if (req.inputs?.change) out.HAYSTACK_CHANGE = req.inputs.change;
  return out;
}

/** Undeclared inputs and values outside a declared set are refused, not ignored. */
export function invalidInputs(c: Capability, inputs: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(inputs)) {
    const spec = c.inputs[k];
    if (!spec) out.push(`${c.name} has no input "${k}" (declared: ${Object.keys(c.inputs).join(", ") || "none"})`);
    else if (spec.values && v !== "" && !spec.values.includes(v)) out.push(`${c.name} input ${k}="${v}" is not one of ${spec.values.join(", ")}`);
  }
  return out;
}

/** What a handler is given: the request, its resolved capability, and the run's event and receipt makers. */
export interface HandlerKit {
  ctx: RunContext;
  req: Request;
  capability: Capability;
  event: (kind: RunEvent["kind"], message?: string, data?: unknown) => void;
  receipt: (status: RunStatus, outputs: Record<string, unknown>, exit_code?: number) => Receipt;
  signal?: AbortSignal;
}

export type Handler = (kit: HandlerKit) => Promise<Receipt>;

const handlers = new Map<string, Handler>();

/**
 * Registers the handler for a built-in capability that another file owns: a higher layer's (workflow or
 * experience), or gate and verify, which gate.ts answers and which this file may not import back. handlers.ts registers them (NS-308). This is
 * the seed of one command registry (NS-295).
 */
export function handle(name: string, handler: Handler): void {
  handlers.set(name, handler);
}

/** Runs a capability and leaves its receipt in the local ledger (see ledger.ts). */
export async function execute(ctx: RunContext, req: Request, emit: Emit, signal?: AbortSignal): Promise<Receipt> {
  // Running a capability is collecting (NS-614): the one place a request becomes a run says so, unless the caller
  // handed a context that explicitly observes (a read grant's tools, judge-only runs).
  const receipt = await executeOnce(entering(ctx), req, emit, signal);
  record(ctx.root, receipt);
  keepHead(ctx.root);
  return receipt;
}

async function executeOnce(ctx: RunContext, req: Request, emit: Emit, signal?: AbortSignal): Promise<Receipt> {
  let seq = 0;
  const event = (kind: RunEvent["kind"], message?: string, data?: unknown) =>
    emit({ type: "event", run: req.run, seq: ++seq, kind, at: new Date().toISOString(), message, data });
  const started_at = new Date().toISOString();
  // NS-928: on a file of the wrong shape nothing is resolved or run; lint says what is wrong with it, and is the one thing that reads it.
  const shape = req.capability === "lint" ? [] : shapeProblems(ctx.config);
  const capability = shape.length ? undefined : resolve(ctx.config, req.capability);
  const receipt = (status: RunStatus, outputs: Record<string, unknown>, exit_code?: number): Receipt => ({
    type: "receipt",
    run: req.run,
    status,
    capability: {
      name: capability?.name ?? req.capability,
      version: capability?.version ?? "unknown",
      source: capability?.source ?? "unresolved",
      ...(capability?.effects ? { effects: capability.effects, definition: capability.version } : {}),
    },
    revision: ctx.revision,
    runner: ctx.runner,
    started_at,
    finished_at: new Date().toISOString(),
    exit_code,
    outputs,
    origin: req.origin ?? "requested",
    tool: toolVersion(),
  });

  if (shape.length) {
    const failures = shape.map((p) => `${p.where}: ${p.message}`);
    for (const f of failures) event("finding", `✗ ${f}`);
    return receipt("failed", { failures, reason: `.haystack cannot be read as meant: ${failures.join("; ")} (hs lint)` });
  }
  if (!capability) {
    event("refused", `no capability named ${req.capability}`);
    return receipt("refused", { reason: `no task by the name ${req.capability}: hs capabilities lists them` });
  }
  if (req.args?.length && !withWords.has(req)) {
    const declared = Object.keys(capability.inputs);
    const reason = `${capability.name} takes no free words from here: words reach a support task only from a person's terminal. Pass its declared inputs by name instead (${declared.length ? declared.join(", ") : "it declares none"}).`;
    event("refused", reason);
    return receipt("refused", { reason, inputs: capability.inputs });
  }
  const invalid = invalidInputs(capability, req.inputs ?? {});
  if (invalid.length) {
    for (const reason of invalid) event("refused", reason);
    return receipt("refused", { reason: invalid.join("; "), inputs: capability.inputs });
  }
  event("started", `${capability.name} (${capability.resolution})`, { inputs: req.inputs ?? {} });

  try {
    switch (capability.name) {
      case "pins": {
        const pins = await checkPins(ctx, undefined, req.inputs?.run === "true");
        for (const p of pins) event("finding", `${p.holds ? "✓" : "✗"} pin ${p.name}${p.holds ? "" : `: ${p.detail.join("; ")}`}`, p);
        // Pins alone never accept a snapshot: only the verify gate's passing verdict does (acceptSnapshot, NS-394).
        const bad = pins.filter((p) => !p.holds);
        // A pin that could not run (its runner left no report, a timeout) is unknown, not failed (NS-393).
        return receipt(!bad.length ? "passed" : bad.every((p) => p.error) ? "unknown" : "failed", { pins });
      }
      case "ratchets": {
        const ratchets = await measureRatchets(ctx);
        for (const r of ratchets) event("finding", r.status === "observed" ? `observed ratchet ${r.name} ${r.detail}` : `${r.status} ratchet ${r.name} ${r.baseline ?? "—"} → ${r.reading ?? "?"}${r.provider ? ` (provider ${r.provider}: ${r.status === "error" ? r.detail : `${r.file}:${r.line}`})` : ""}`, r);
        for (const r of ratchets) if (r.note) event("finding", r.note);
        return receipt(OUTCOME_TABLE[ratchetsOutcome(ratchets)].status, { ratchets: ratchets.map(withVerdict) });
      }
      case "measure": {
        const pins = await checkPins(ctx);
        const ratchets = await measureRatchets(ctx);
        const measures = await takeMeasures(ctx);
        for (const p of pins) event("finding", `${p.holds ? "✓" : "✗"} pin ${p.name}${p.cached ? " (cached)" : ""}`);
        for (const r of ratchets) event("finding", r.status === "observed" ? `observed ratchet ${r.name} ${r.detail}` : `${r.status} ratchet ${r.name} ${r.baseline ?? "—"} → ${r.reading ?? "?"}${r.provider ? ` (provider ${r.provider}: ${r.status === "error" ? r.detail : `${r.file}:${r.line}`})` : ""}${r.cached ? " (cached)" : ""}`);
        for (const m of measures) event("finding", `measure ${m.name} ${m.value ?? m.error}${m.unit ? ` ${m.unit}` : ""}${m.cached ? " (cached)" : ""}`);
        const pinOutcome = pins.every((p) => p.holds) ? "holds" : pins.filter((p) => !p.holds).every((p) => p.error) ? "unknown" : "fails";
        return receipt(OUTCOME_TABLE[envelopeOutcome([{ outcome: pinOutcome as Outcome }, { outcome: ratchetsOutcome(ratchets) }])].status, { pins, ratchets: ratchets.map(withVerdict), measures });
      }
      case "lint": {
        const r = await lintFacts(ctx);
        for (const i of r.errors) event("finding", `✗ ${i.where} ${i.message}`);
        return receipt(r.errors.length ? "failed" : "passed", { ...r, failures: r.errors.map((i) => `${i.where}: ${i.message}`) });
      }
      case "atlas": {
        const { atlasView } = await import("./atlas.ts");
        const { readAtlas } = await import("./facts.ts");
        const facts = await readRegister(ctx.root, ctx.config.register);
        const read = await readAtlas(ctx.root, ctx.config, facts.items);
        return receipt("passed", { ...atlasView(read.atlas, facts.items, ctx.config.atlas?.aliases), ...(read.stale ? { stale: read.stale } : {}) });
      }
      default: {
        // A capability a higher layer owns (handlers.ts registers them): core never imports upward (NS-308).
        const handler = handlers.get(capability.name);
        if (handler) return await handler({ ctx, req, capability, event, receipt, signal });
        if (!capability.command) return receipt("error", { reason: `${capability.name} has no command, and no handler is loaded for it in this process (handlers.ts)` });
        // NS-372: a support task's receipt says what its inputs were, when it declares them (the digest a cached pass is kept by).
        const task = capability.name.startsWith("repo:") ? ctx.config.support?.[capability.name.slice(5)] : undefined;
        const inputs_digest = task?.cache_inputs?.length ? (await passFor(ctx.root, capability.name.slice(5), capability.command, task.cache_inputs, toolVersion().version, task)).digest : undefined;
        const said: string[] = [];
        const heard: string[] = [];
        const told = (report: Record<string, string>, slot?: string) => shell(capability.command!, ctx.root, { ...env(req, capability, ctx), ...report, ...(slot ? { HAYSTACK_SLOT: slot } : {}) }, (line, stream) => {
            event("output", line, { stream });
            heard.push(line);
            if (inputs_digest && said.push(line) > 2 * KEPT_LINES) said.splice(0, KEPT_LINES);
          },
          signal,
          capability.timeout,
          req.args ?? [],
        );
        // NS-841: HAYSTACK_REPORT is emptied where nothing is to be written, so a task never writes into the report of a run around it.
        // NS-883: it is written for a pass that will be kept, too, whoever asked for the run.
        const reported = task?.report !== undefined && (ctx.reports || inputs_digest) ? await import("./spec-report.ts") : undefined;
        const reports: NonNullable<RunContext["reports"]> = [];
        const runIt = (slot?: string) => reported ? reported.withReport(ctx.root, capability.name.slice(5), task!.report!, reports, (report) => told(report, slot)) : told({ HAYSTACK_REPORT: "" }, slot);
        // NS-542: a heavy task takes a machine slot first (not in CI, not under --pure), and gives it back whatever happens.
        const slots = await import("./slots.ts");
        const want = { dir: slots.slotsDir(ctx.config.machine, ctx.root), slots: slots.slotCount(ctx.config.machine), task: capability.name.slice(5), root: ctx.root, signal };
        const r = !task?.heavy || slots.slotsOff() ? await runIt() : ctx.slot ? await runIt(await ctx.slot.take(want)) : await slots.withSlot(want, runIt);
        if (signal?.aborted) return receipt("cancelled", { tail: r.tail }, r.exitCode);
        ctx.reports?.push(...reports);
        // NS-710: a pass is kept whoever asked for the run, so a suite run in a lane answers its landing's gate. Not one given words or
        // inputs of its own: it may have run a part.
        if (inputs_digest && r.exitCode === 0 && !r.timedOut && !req.args?.length && !Object.keys(req.inputs ?? {}).length) {
          keepPass(ctx.root, capability.name.slice(5), inputs_digest, ctx.revision, keptOutput(said));
          for (const report of reports) await reported!.keepReport(ctx.root, inputs_digest, report);
        }
        // NS-942: the failed tests are named from the whole output, here where they failed; the ledger keeps them.
        const failed = r.exitCode !== 0 && r.fails ? failedTests(heard.join("\n"))?.map(({ file, ...f }) => ({ spec: file, ...f })) : undefined;
        return receipt(r.exitCode === 0 && !r.timedOut ? "passed" : "failed", { tail: r.tail, ...(failed ? { failed } : {}), ...(r.exitCode !== 0 && r.stderr?.length ? { stderr: r.stderr.slice(-5) } : {}), ...(r.fails ? { fails: r.fails } : {}), ...(r.outcome ? { outcome: r.outcome } : {}), ...(inputs_digest ? { inputs_digest } : {}) }, r.exitCode);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    event("notice", `error: ${message}`);
    return receipt("error", { reason: message });
  }
}
