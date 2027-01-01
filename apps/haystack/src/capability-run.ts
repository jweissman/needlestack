// One request for a capability, from the words it may carry to its receipt, bound to the capability version, inputs,
// runner and revision. What a built-in does is the engine's (execute.ts); a declared command is run here.

import { join } from "node:path";
import type { Receipt, RunEvent, RunStatus } from "../../../packages/protocol/src/index.ts";
import { resolve, type Capability } from "./capabilities.ts";
import { failedTests } from "./flakes.ts";
import { gitOk } from "./git.ts";
import { keepHead } from "./head.ts";
import { record } from "./ledger.ts";
import { keepPass, passFor } from "./measure.ts";
import { entering } from "./observation.ts";
import { shapeProblems } from "./requirements.ts";
import type { RunContext } from "./run-context.ts";
import { shell } from "./shell.ts";
import { haystackDir } from "./state.ts";
import { toolVersion } from "./version.ts";

/** The lines of a pass a cache entry keeps: enough for a summary at the end. */
const KEPT_LINES = 120;

const KEPT_CHARS = 16000;

const keptOutput = (lines: string[]) => lines.slice(-KEPT_LINES).join("\n").slice(-KEPT_CHARS);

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
 * an MCP call, a job or a request built anywhere else is not in the set, and the one check in runOnce refuses
 * its args. `origin: "direct"` is not the proof: MCP sets it too. (A gate's one use of words, a failed test file's own path, is marked here.)
 */
const withWords = new WeakSet<Request>();

/** The CLI entry point's mark: `hs <task> WORDS` passes the words as "$@". */
export function terminalWords(req: Request): Request {
  withWords.add(req);
  return req;
}

/** The gate's mark (NS-656): the path of one existing test file, given to the task that [support.X] alone names. support-run.ts alone calls it. */
export function gateWords(req: Request): Request {
  withWords.add(req);
  return req;
}

/** The landing queue's mark: the names of the refs hs's own queue holds, given to the declared queue_support task. */
export function queueWords(req: Request): Request {
  withWords.add(req);
  return req;
}

export type Emit = (event: RunEvent) => void;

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

function env(req: Request, capability: Capability, ctx: RunContext): Record<string, string> {
  const out: Record<string, string> = {
    HAYSTACK_ROOT: ctx.root,
    HAYSTACK_RUN: req.run,
    HAYSTACK_CAPABILITY: capability.name,
    HAYSTACK_REVISION: ctx.revision,
  };
  for (const [k, v] of Object.entries(req.inputs ?? {})) out[`HAYSTACK_INPUT_${k.toUpperCase()}`] = v;
  if (req.inputs?.change) out.HAYSTACK_CHANGE = req.inputs.change;
  // A landing puts one version of a file after another in one folder, within a second: Python takes what it compiled of the first for the second, where both are
  // as long, and trunk was blamed for what a lane broke.
  if (ctx.excuses) out.PYTHONDONTWRITEBYTECODE = "1";
  // What Python compiles is kept out of a tree that does not ignore it, which would read as changed after each run (NS-1138).
  else if (/\bpy|\btox\b|\bnox\b|\bmake\b|\bjust\b/.test(String(capability.command)) && !process.env.PYTHONPYCACHEPREFIX && !gitOk(ctx.root, "check-ignore", "-q", "__pycache__/a.pyc")) {
    const kept = haystackDir(ctx.root);
    if (kept) out.PYTHONPYCACHEPREFIX = join(kept, "pycache");
  }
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

async function runOnce(ctx: RunContext, req: Request, emit: Emit, signal: AbortSignal | undefined, body: Handler): Promise<Receipt> {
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
    return await body({ ctx, req, capability, event, receipt, signal });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    event("notice", `error: ${message}`);
    return receipt("error", { reason: message });
  }
}

/** Runs a request: what may be refused is, `body` does the work, and the receipt is left in the local ledger (see ledger.ts). */
export async function runRequest(ctx: RunContext, req: Request, emit: Emit, signal: AbortSignal | undefined, body: Handler): Promise<Receipt> {
  // Running a capability is collecting (NS-614): the one place a request becomes a run says so, unless the caller
  // handed a context that explicitly observes (a read grant's tools, judge-only runs).
  const receipt = await runOnce(entering(ctx), req, emit, signal, body);
  record(ctx.root, receipt);
  keepHead(ctx.root);
  return receipt;
}

/** A capability that is a declared command: it runs, holding a machine slot where it is heavy, and its pass and report are kept. */
export const runDeclared: Handler = async ({ ctx, req, capability, event, receipt, signal }) => {
  if (!capability.command) return receipt("error", { reason: `${capability.name} has no command, and no handler is loaded for it in this process (handlers.ts)` });
  // NS-372: a support task's receipt says what its inputs were, when it declares them (the digest a cached pass is kept by).
  const task = capability.name.startsWith("repo:") ? ctx.config.support?.[capability.name.slice(5)] : undefined;
  const inputs_digest = task?.cache_inputs?.length ? (await passFor(ctx.root, capability.name.slice(5), capability.command, task.cache_inputs, toolVersion().version, task)).digest : undefined;
  const said: string[] = [];
  const heard: string[] = [];
  const { editedSince, editedWords, startOfRun } = await import("./edited.ts");
  let began = 0; // when it starts, and not when it began to wait for a slot
  const told = async (report: Record<string, string>, slot?: string) => (began = await startOfRun(), shell(capability.command!, ctx.root, { ...env(req, capability, ctx), ...report, ...(slot ? { HAYSTACK_SLOT: slot } : {}) }, (line, stream) => {
      event("output", line, { stream });
      heard.push(line);
      if (inputs_digest && said.push(line) > 2 * KEPT_LINES) said.splice(0, KEPT_LINES);
    },
    signal,
    capability.timeout,
    req.args ?? [],
  ));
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
  const tests = (await import("./their-fails.ts")).testsPassed(heard);
  // NS-710: a pass is kept whoever asked for the run, so a suite run in a lane answers its landing's gate. Not one given words or
  // inputs of its own: it may have run a part.
  if (inputs_digest && r.exitCode === 0 && !r.timedOut && !req.args?.length && !Object.keys(req.inputs ?? {}).length) {
    keepPass(ctx.root, capability.name.slice(5), inputs_digest, ctx.revision, keptOutput(said), tests);
    for (const report of reports) await reported!.keepReport(ctx.root, inputs_digest, report);
  }
  const edited = r.exitCode !== 0 || r.timedOut ? await editedSince(ctx.root, began) : [];
  const under = editedWords(edited);
  for (const line of under) event("output", line);
  // NS-942: the failed tests are named from the whole output, here where they failed; the ledger keeps them.
  const failed = r.exitCode !== 0 && r.fails ? (failedTests(heard.join("\n")) ?? (await import("./their-fails.ts")).placedFails(heard, ctx.root))?.map(({ file, ...f }) => ({ spec: file, ...f })) : undefined;
  return receipt(r.exitCode === 0 && !r.timedOut ? "passed" : "failed", { tail: [...r.tail, ...under], ...(tests === undefined ? {} : { tests }), ...(edited.length ? { edited: edited.slice(0, 20) } : {}), ...(failed ? { failed } : {}), ...(r.exitCode !== 0 && r.stderr?.length ? { stderr: r.stderr.slice(-5) } : {}), ...(r.fails ? { fails: r.fails } : {}), ...(r.outcome ? { outcome: r.outcome } : {}), ...(inputs_digest ? { inputs_digest } : {}) }, r.exitCode);
};

/** A support task run by hs itself (support-run.ts): a declared command, so it needs nothing of the engine (execute.ts). */
export const runTask = (ctx: RunContext, req: Request, emit: Emit, signal?: AbortSignal): Promise<Receipt> => runRequest(ctx, req, emit, signal, runDeclared);
