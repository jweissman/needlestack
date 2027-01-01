// Runs one declared command in a process group of its own, bounded in time, and says how it ended. It knows nothing of
// receipts, pins or ratchets.

import { commandForm, commandText, type Command } from "../../../packages/protocol/src/index.ts";
import { ranSomething } from "./gitmemo.ts";
import { taskOf } from "./invocations.ts";
import { notWhileStaying } from "./stays.ts";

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
  notWhileStaying(commandText(command));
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
  const theirs = new (await import("./their-fails.ts")).TheirFails(); // loaded by what runs something, not by every start of hs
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
      theirs.read(line);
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
    if (!fails.length && outcome === "failed") fails.push(...theirs.said());
    return { exitCode, stdout, tail, timedOut, outcome, stderr, ...(fails.length ? { fails: fails.slice(0, FAIL_LINES) } : {}) };
  } finally {
    ranSomething();
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/** The number a command printed: the last one in what it wrote. */
export function lastNumber(text: string): number | undefined {
  const all = text.match(/-?\d+(?:\.\d+)?/g);
  return all ? Number(all.at(-1)) : undefined;
}
