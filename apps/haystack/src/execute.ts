// Executes one resolved capability, streaming events and ending in a receipt
// bound to the capability version, inputs, runner and revision.

import type { HaystackConfig, Ratchet, Receipt, RunEvent, RunStatus } from "../../../packages/protocol/src/index.ts";
import { acceptFacts, hydrate, type Facts } from "./facts.ts";
import { resolve, type Capability } from "./capabilities.ts";
import { atlasPins, checkAtlasPins, runAtlasPins } from "./pins.ts";
import { record } from "./ledger.ts";
import { toolVersion } from "./version.ts";
export { toolVersion } from "./version.ts";
import { cached, readings, recordReading, series } from "./measure.ts";
import { readRegister, select } from "./register.ts";

export interface RunContext {
  root: string;
  config: HaystackConfig;
  runner: string;
  revision: string;
  /** Ignore cached results and re-run every check. */
  fresh?: boolean;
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

export type Emit = (event: RunEvent) => void;

const TAIL = 20;

export async function revisionOf(root: string): Promise<string> {
  const head = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: root, stderr: "ignore" });
  if (head.exitCode !== 0) return "worktree";
  const dirty = Bun.spawnSync(["git", "status", "--porcelain"], { cwd: root, stderr: "ignore" });
  const rev = head.stdout.toString().trim();
  return dirty.stdout.toString().trim() ? `${rev}+dirty` : rev;
}

export interface ShellResult {
  exitCode: number;
  stdout: string;
  tail: string[];
  /** Set when the command ran past its timeout and its process group was killed. */
  timedOut?: string;
  /**
   * How it ended, so a receipt never calls the environment a product failure (NS-267): ran and passed; failed;
   * timed out; killed by a signal; or refused by the sandbox (EPERM, operation not permitted).
   */
  outcome?: "passed" | "failed" | "timeout" | "signal" | "refused";
}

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

/** Kills the command's whole process group; children that outlive it would otherwise hold its pipes open. */
function killGroup(pid: number, signal: NodeJS.Signals = "SIGKILL") {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

/**
 * Commands run in their own process group, so the terminal's Ctrl-C no longer reaches them. Forward it (and
 * SIGTERM) to every live group, exit if nobody else handles the signal, and kill what is left on exit.
 */
const live = new Set<number>();
let forwarding = false;
function track(pid: number) {
  live.add(pid);
  if (forwarding) return;
  forwarding = true;
  process.on("exit", () => {
    for (const g of live) killGroup(g);
  });
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    const forward = () => {
      for (const g of live) killGroup(g, sig);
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
  command: string,
  root: string,
  env: Record<string, string>,
  onLine?: (line: string, stream: "stdout" | "stderr") => void,
  signal?: AbortSignal,
  timeout = DEFAULT_TIMEOUT,
  args: string[] = [],
): Promise<ShellResult> {
  // `sh -c CMD hs A B`: A and B are "$1" "$2" ("$@") inside CMD, passed as data, never parsed as shell.
  const proc = Bun.spawn(["sh", "-c", command, "hs", ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
  });
  track(proc.pid);
  void proc.exited.then(() => live.delete(proc.pid));
  let timedOut: string | undefined;
  const timer = setTimeout(() => {
    timedOut = `timed out after ${timeout}s`;
    killGroup(proc.pid);
  }, timeout * 1000);
  const abort = () => killGroup(proc.pid);
  signal?.addEventListener("abort", abort);
  if (signal?.aborted) abort();
  // A leftover child (e.g. a server a test left running) keeps the pipes open after the shell exits.
  void proc.exited.then(() => killGroup(proc.pid));
  const tail: string[] = [];
  let stdout = "";
  const pump = async (stream: ReadableStream<Uint8Array>, name: "stdout" | "stderr") => {
    const decoder = new TextDecoder();
    let buffered = "";
    const flush = (line: string) => {
      tail.push(line);
      if (tail.length > TAIL) tail.shift();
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
    return { exitCode, stdout, tail, timedOut, outcome };
  } finally {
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
  cached?: boolean;
}

/** Every entry, or only the one named. */
const named = <T>(entries: Record<string, T> | undefined, only?: string) =>
  Object.entries(entries ?? {}).filter(([name]) => !only || name === only);

/** The command's facts snapshot (facts.ts): providers run once, through the same shell as every check. */
export function factsOf(ctx: RunContext, fresh = false): Promise<Facts> {
  return hydrate(ctx, (command, timeout) => shell(command, ctx.root, {}, undefined, undefined, timeout), !!ctx.fresh || fresh);
}

/** lint over the command's snapshot: a provider's items are this command's, so lint never waits on pins (NS-315). */
export async function lintFacts(ctx: RunContext) {
  const { lint } = await import("./lint.ts");
  const facts = ctx.config.provider ? await factsOf(ctx) : undefined;
  return facts?.providers.length ? lint(ctx.root, ctx.config, facts.provided, facts.atlas) : lint(ctx.root, ctx.config);
}

export async function checkPins(ctx: RunContext, only?: string, run = false): Promise<PinResult[]> {
  const out: PinResult[] = [];
  for (const [name, pin] of named(ctx.config.pin, only)) {
    const { result, cached: hit } = await cached(ctx, `pin:${name}`, pin.command, pin.inputs, async () => {
      const r = await shell(pin.command, ctx.root, {}, undefined, undefined, pin.timeout);
      return { holds: r.exitCode === 0 && !r.timedOut, detail: r.tail.slice(-5) };
    });
    recordReading(ctx.root, { kind: "pin", name, at: new Date().toISOString(), revision: ctx.revision, holds: result.holds, cached: hit });
    out.push({ name, description: pin.description, ...result, cached: hit });
  }
  // Atlas pins: executable docs, checked quasi-statically (`run` runs their tests first). The atlas is the command's
  // snapshot (facts.ts), so a projected atlas reads the same register every other requirement reads.
  const facts = await factsOf(ctx, run);
  const atlas = facts.atlas;
  const quarantine = (ctx.config as { pins?: { quarantine?: string } }).pins?.quarantine;
  const atlasResults = run ? await runAtlasPins(ctx.root, atlas, ctx.revision, undefined, quarantine) : await checkAtlasPins(ctx.root, atlas, quarantine);
  for (const p of atlasResults.filter((p) => !only || p.name === only)) out.push({ name: p.name, description: p.claim, holds: p.holds, detail: p.detail });
  // Provided pins (NS-270): the repository's own runner vouches for what hs cannot read; faults fail closed.
  if (facts.providers.length) {
    const { asPins } = await import("./providers.ts");
    for (const p of asPins(facts.providers).filter((p) => !only || p.name === only)) out.push({ name: p.name, description: p.claim, holds: p.holds, detail: p.detail });
  }
  return out;
}

export interface MeasureResult {
  name: string;
  value?: number;
  unit?: string;
  description?: string;
  cached?: boolean;
  previous?: number;
  error?: string;
}

/** Measures are watched, not judged: a reading, its unit, and the previous revision's value. */
export async function takeMeasures(ctx: RunContext, only?: string): Promise<MeasureResult[]> {
  const out: MeasureResult[] = [];
  for (const [name, measure] of named(ctx.config.measure, only)) {
    const history = series(readings(ctx.root, { kind: "measure", name })).filter((s) => s.revision !== ctx.revision);
    const { result, cached: hit } = await cached(ctx, `measure:${name}`, measure.command, measure.inputs, async () => {
      const r = await shell(measure.command, ctx.root, {}, undefined, undefined, measure.timeout);
      if (r.timedOut) return { error: r.timedOut };
      const value = lastNumber(r.stdout);
      return value === undefined ? { error: r.tail.slice(-2).join(" ") || "command printed no number" } : { value };
    });
    if (result.value !== undefined) recordReading(ctx.root, { kind: "measure", name, at: new Date().toISOString(), revision: ctx.revision, value: result.value, cached: hit });
    out.push({ name, unit: measure.unit, description: measure.description, ...result, cached: hit, previous: history.at(-1)?.value });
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
  /** A nonincreasing ratchet at zero: nothing it counts may exist, so any reading above zero fails. */
  existence?: boolean;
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

export async function measureRatchets(ctx: RunContext, only?: string): Promise<RatchetResult[]> {
  const out: RatchetResult[] = [];
  for (const [name, ratchet] of named(ctx.config.ratchet, only)) {
    const compare = ratchet.compare ?? "nonincreasing";
    const base = { name, compare, description: ratchet.description };
    if (ratchet.source) {
      // Held numbers the repository already keeps (NS-209): read as they are, each value judged on its own.
      const { freshness, heldResults } = await import("./held.ts");
      const text = await Bun.file(`${ctx.root}/${ratchet.source}`).text().catch(() => undefined);
      if (text === undefined) {
        out.push({ ...base, status: "error", detail: `${ratchet.source} does not exist` });
        continue;
      }
      let today: string | undefined;
      if (ratchet.command) {
        const r = await shell(ratchet.command, ctx.root, {}, undefined, undefined, ratchet.timeout);
        if (r.timedOut || r.exitCode !== 0) {
          out.push({ ...base, status: "error", detail: endedBy(r) ?? r.tail.slice(-2).join(" ") });
          continue;
        }
        today = r.stdout;
      }
      const results = heldResults(name, { ...ratchet, source: ratchet.source }, text, today, freshness(ctx.root, ratchet.source));
      for (const h of results) if (h.reading !== undefined) recordReading(ctx.root, { kind: "ratchet", name: h.name, at: new Date().toISOString(), revision: ctx.revision, value: h.reading, cached: false });
      out.push(...results);
      continue;
    }
    if (!ratchet.command) {
      out.push({ ...base, status: "error", detail: "a ratchet needs a command, or a source of held numbers" });
      continue;
    }
    const command = ratchet.command;
    const { result, cached: hit } = await cached(ctx, `ratchet:${name}`, command, ratchet.inputs, async () => {
      const r = await shell(command, ctx.root, {}, undefined, undefined, ratchet.timeout);
      if (r.timedOut) return { error: r.timedOut };
      const reading = lastNumber(r.stdout);
      if (r.exitCode !== 0 && reading === undefined) return { error: r.tail.slice(-3).join("\n") };
      // A reading from a run the sandbox refused or a signal cut short is not a reading of the product.
      if (r.outcome === "refused" || r.outcome === "signal") return { error: endedBy(r)! };
      if (reading === undefined) return { error: "command printed no number" };
      return { reading };
    });
    if (result.reading === undefined) {
      out.push({ ...base, status: "error", detail: result.error, cached: hit });
      continue;
    }
    recordReading(ctx.root, { kind: "ratchet", name, at: new Date().toISOString(), revision: ctx.revision, value: result.reading, cached: hit });
    const baseline = await readBaseline(ctx.root, ratchet);
    const existence = isExistence(compare, baseline) || undefined;
    out.push({ ...base, reading: result.reading, baseline, status: judge(compare, result.reading, baseline), cached: hit, existence });
  }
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
export async function tightenRatchets(ctx: RunContext, only?: string): Promise<string[]> {
  const changed: string[] = [];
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
  for (const r of await measureRatchets(ctx, only)) {
    const ratchet = ctx.config.ratchet?.[r.name];
    if (!ratchet?.baseline || r.reading === undefined) continue;
    if (r.status === "improved" || r.status === "unbaselined") {
      await Bun.write(`${ctx.root}/${ratchet.baseline}`, `${JSON.stringify({ value: r.reading }, null, 2)}\n`);
      const zero = isExistence(r.compare, r.reading) ? " (now an existence test)" : "";
      changed.push(`${r.name}: ${r.baseline ?? "none"} → ${r.reading}${zero}`);
    }
  }
  return changed;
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
}

/** Gold: one verdict citing its silver facts. Nothing here is written back. */
export async function verify(ctx: RunContext): Promise<Verification> {
  // Sequential: checks share the cache file and may share the machine. One snapshot first: every dimension reads it.
  const facts = await factsOf(ctx);
  const register = facts.register;
  const pins = await checkPins(ctx);
  const ratchets = await measureRatchets(ctx);
  // A provider's fault says what went wrong (a missing ID, a summary that disagrees), not just that it failed.
  const pinFailures = pins.filter((p) => !p.holds).map((p) => `pin: ${p.name} does not hold${p.name.startsWith("provider:") && p.detail?.length ? `: ${p.detail.join("; ")}` : ""}`);
  const ratchetFailures = ratchets
    .filter((r) => r.status === "regressed" || r.status === "error")
    .map((r) =>
      r.status === "error"
        ? `ratchet: ${r.name} could not be measured (${r.detail})`
        : r.existence
          ? `ratchet: ${r.name} must stay at zero; found ${r.reading}`
          : `ratchet: ${r.name} regressed ${r.baseline} → ${r.reading} (${r.compare})`,
    );
  // Boundaries: an import that crosses a line not in the baseline, or a knot of files that grew.
  const { checkBoundary } = await import("./boundaries.ts");
  const boundaryFailures: string[] = [];
  for (const [name, b] of Object.entries(ctx.config.boundary ?? {})) {
    const r = await checkBoundary(ctx.root, name, b);
    for (const v of r.fresh) boundaryFailures.push(`boundary: ${name}: ${v} crosses a line (hs boundaries ${name})`);
    if (r.knot.baseline !== undefined && r.knot.size > r.knot.baseline) boundaryFailures.push(`boundary: ${name}: a knot of ${r.knot.size} files import each other (baseline ${r.knot.baseline})`);
  }
  // The register dimension is lint's errors: whatever would stop a downstream tool reading it.
  const { lint } = await import("./lint.ts");
  const linted = facts.providers.length ? await lint(ctx.root, ctx.config, facts.provided, facts.atlas) : await lint(ctx.root, ctx.config);
  const registerFailures = linted.errors.map((i) => `register: ${i.where}: ${i.message}`);
  const open = register.items.filter((i) => i.state !== "closed");
  const failures = [...registerFailures, ...pinFailures, ...ratchetFailures, ...boundaryFailures];
  // The verdict passed over this snapshot: accept it, whole (facts.ts). A failed one leaves the last accepted.
  if (!failures.length) acceptFacts(ctx.root, facts, "verify");
  return {
    dimensions: { register: registerFailures.length, pins: pinFailures.length, ratchets: ratchetFailures.length, boundaries: boundaryFailures.length },
    failures,
    stats: {
      items: register.items.length,
      open: open.length,
      openDefects: open.filter((i) => i.kind === "defect").length,
      pins: pins.length,
      ratchets: ratchets.length,
    },
    ratchets,
    pins: pins.map((p) => ({ name: p.name, holds: p.holds })),
    attention: open
      .filter((i) => i.kind !== "initiative" && /^P[01]$/i.test(i.pri))
      .map((i) => ({ id: i.id, what: i.what, kind: i.kind, pri: i.pri, source: `${i.source}:${i.line}` })),
    notices: facts.providers
      .filter((p) => ctx.config.provider?.[p.provider]?.census && (p.added?.items.length || p.added?.pins.length))
      .map((p) => `provider ${p.provider}: ${p.added!.items.length} items and ${p.added!.pins.length} pins are not in its census yet; hs ratchets --update adds them`),
  };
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

/** Runs a capability and leaves its receipt in the local ledger (see ledger.ts). */
export async function execute(ctx: RunContext, req: Request, emit: Emit, signal?: AbortSignal): Promise<Receipt> {
  const receipt = await executeOnce(ctx, req, emit, signal);
  record(ctx.root, receipt);
  return receipt;
}

async function executeOnce(ctx: RunContext, req: Request, emit: Emit, signal?: AbortSignal): Promise<Receipt> {
  let seq = 0;
  const event = (kind: RunEvent["kind"], message?: string, data?: unknown) =>
    emit({ type: "event", run: req.run, seq: ++seq, kind, at: new Date().toISOString(), message, data });
  const started_at = new Date().toISOString();
  const capability = resolve(ctx.config, req.capability);
  const receipt = (status: RunStatus, outputs: Record<string, unknown>, exit_code?: number): Receipt => ({
    type: "receipt",
    run: req.run,
    status,
    capability: {
      name: capability?.name ?? req.capability,
      version: capability?.version ?? "unknown",
      source: capability?.source ?? "unresolved",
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

  if (!capability) {
    event("refused", `no capability named ${req.capability}`);
    return receipt("refused", { reason: `unknown capability ${req.capability}` });
  }
  const invalid = invalidInputs(capability, req.inputs ?? {});
  if (invalid.length) {
    for (const reason of invalid) event("refused", reason);
    return receipt("refused", { reason: invalid.join("; "), inputs: capability.inputs });
  }
  event("started", `${capability.name} (${capability.resolution})`, { inputs: req.inputs ?? {} });

  try {
    switch (capability.name) {
      case "gate": {
        const { gates, runGate } = await import("./gate.ts");
        const name = req.inputs?.name;
        if (!name) return receipt("passed", { gates: Object.entries(gates(ctx.config)).map(([n, g]) => ({ name: n, ...g })) });
        if (!gates(ctx.config)[name]) return receipt("refused", { reason: `no gate named ${name}` });
        const g = await runGate(ctx, name);
        for (const r of g.requirements) event("finding", `${r.passed ? "✓" : "✗"} ${r.requirement}${r.detail.length ? `: ${r.detail.join("; ")}` : ""}`, r);
        return receipt(g.passed ? "passed" : "failed", { ...g });
      }
      case "verify": {
        // `verify` is a gate; a [gate.verify] replaces its default of lint, pins, ratchets.
        if (ctx.config.gate?.verify) {
          const { runGate } = await import("./gate.ts");
          const g = await runGate(ctx, "verify");
          for (const f of g.failures) event("finding", f);
          return receipt(g.passed ? "passed" : "failed", { ...g });
        }
        const v = await verify(ctx);
        for (const f of v.failures) event("finding", f);
        // A gain not held is a gate that guards less than it seems (NS-290): tests held at 149 while 352 passed.
        for (const d of drifted(v.ratchets)) event("notice", d);
        for (const n of v.notices) event("notice", n);
        return receipt(v.failures.length ? "failed" : "passed", { ...v, drifted: drifted(v.ratchets) });
      }
      case "pins": {
        const pins = await checkPins(ctx, undefined, req.inputs?.run === "true");
        for (const p of pins) event("finding", `${p.holds ? "✓" : "✗"} pin ${p.name}${p.holds ? "" : `: ${p.detail.join("; ")}`}`, p);
        // Every pin holds over this snapshot: it is accepted, whole (facts.ts).
        if (pins.every((p) => p.holds) && ctx.config.provider) acceptFacts(ctx.root, await factsOf(ctx, req.inputs?.run === "true"), "pins");
        return receipt(pins.every((p) => p.holds) ? "passed" : "failed", { pins });
      }
      case "ratchets": {
        const ratchets = await measureRatchets(ctx);
        for (const r of ratchets) event("finding", r.status === "observed" ? `observed ratchet ${r.name} ${r.detail}` : `${r.status} ratchet ${r.name} ${r.baseline ?? "—"} → ${r.reading ?? "?"}`, r);
        const bad = ratchets.some((r) => r.status === "regressed" || r.status === "error");
        return receipt(bad ? "failed" : "passed", { ratchets });
      }
      case "measure": {
        const pins = await checkPins(ctx);
        const ratchets = await measureRatchets(ctx);
        const measures = await takeMeasures(ctx);
        for (const p of pins) event("finding", `${p.holds ? "✓" : "✗"} pin ${p.name}${p.cached ? " (cached)" : ""}`);
        for (const r of ratchets) event("finding", r.status === "observed" ? `observed ratchet ${r.name} ${r.detail}` : `${r.status} ratchet ${r.name} ${r.baseline ?? "—"} → ${r.reading ?? "?"}${r.cached ? " (cached)" : ""}`);
        for (const m of measures) event("finding", `measure ${m.name} ${m.value ?? m.error}${m.unit ? ` ${m.unit}` : ""}${m.cached ? " (cached)" : ""}`);
        const bad = !pins.every((p) => p.holds) || ratchets.some((r) => r.status === "regressed" || r.status === "error");
        return receipt(bad ? "failed" : "passed", { pins, ratchets, measures });
      }
      case "register": {
        const facts = await readRegister(ctx.root, ctx.config.register);
        const items = select(facts.items, { ...req.inputs });
        // The running sprint travels with the items, so needle's plan lifts it without reaching into Haystack.
        const { currentSprint } = await import("./sprint.ts");
        const sprint = currentSprint(ctx.root, ctx.config);
        return receipt("passed", { items, faults: facts.faults, count: items.length, ...(sprint ? { sprint: { id: sprint.id, ids: sprint.streams.flatMap((x) => x.ids) } } : {}) });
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
      case "punchlist": {
        const { readAtlas } = await import("./facts.ts");
        const { punchlist } = await import("./punchlist.ts");
        const { registerVersions, transitions } = await import("./history.ts");
        const facts = await readRegister(ctx.root, ctx.config.register);
        const history = transitions(await registerVersions(ctx.root, ctx.config.register)).items;
        const list = punchlist(facts.items, {
          kinds: req.inputs?.kind ? [req.inputs.kind] : ctx.config.punchlist?.kinds,
          atlas: (await readAtlas(ctx.root, ctx.config, facts.items)).atlas,
          firstSeen: new Map([...history].map(([id, h]) => [id, h.firstSeen])),
        });
        return receipt("passed", { punchlist: list.map((p) => ({ ...p, item: { id: p.item.id, what: p.item.what, pri: p.item.pri, kind: p.item.kind, capability: p.item.capability } })) });
      }
      case "publish": {
        const { publishReports, projectSlug, TOPICS } = await import("./publish.ts");
        const { readNeedleConfig } = await import("../../../packages/protocol/src/index.ts");
        const id = await readNeedleConfig(ctx.root).then((c) => c.repository.id).catch(() => undefined);
        const topics = (req.inputs?.topics?.split(",").map((t) => t.trim()) ?? [...TOPICS]) as (typeof TOPICS)[number][];
        const done = await publishReports(ctx, projectSlug(ctx.root, id), topics);
        for (const d of done) event("finding", `published ${d.topic}: ${d.summary}`);
        return receipt("passed", { published: done });
      }
      case "recon": {
        const { recon } = await import("./recon.ts");
        return receipt("passed", { ...(await recon(ctx.root, req.inputs?.days ? Number(req.inputs.days) : undefined)) });
      }
      case "stats": {
        const { stats } = await import("./stats.ts");
        const s = await stats(ctx, { windowDays: req.inputs?.days ? Number(req.inputs.days) : undefined });
        return receipt("passed", { ...s });
      }
      case "register-add":
      case "register-set": {
        const i = req.inputs ?? {};
        // The same path as hs register: in place, or through the repository's adapter (NS-274).
        const { planChange } = await import("./adapters.ts");
        let plan;
        try {
          plan = await planChange(
            ctx.root,
            ctx.config,
            capability.name === "register-add"
              ? { op: "add", item: { id: i.id ?? "", what: i.what ?? "", kind: i.kind, pri: i.pri, capability: i.capability, section: i.section, initiative: i.initiative, needs: i.needs, owner: i.owner } }
              : { op: "set", id: i.id ?? "", fields: { state: i.state ?? "" } },
            (command, env, timeout) => shell(command, ctx.root, env, undefined, undefined, timeout),
          );
        } catch (e) {
          return receipt("refused", { reason: (e as Error).message });
        }
        for (const f of plan.files) await Bun.write(`${ctx.root}/${f.path}`, f.next);
        event("finding", plan.description);
        return receipt("passed", { changed: plan.files.map((f) => f.path).join(", "), description: plan.description, ...(plan.adapter ? { adapter: plan.adapter } : {}) });
      }
      default: {
        if (!capability.command) return receipt("error", { reason: "capability has no command" });
        const r = await shell(capability.command, ctx.root, env(req, capability, ctx), (line, stream) =>
          event("output", line, { stream }),
          signal,
          capability.timeout,
          req.origin === "direct" ? (req.args ?? []) : [],
        );
        if (signal?.aborted) return receipt("cancelled", { tail: r.tail }, r.exitCode);
        return receipt(r.exitCode === 0 && !r.timedOut ? "passed" : "failed", { tail: r.tail }, r.exitCode);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    event("notice", `error: ${message}`);
    return receipt("error", { reason: message });
  }
}
