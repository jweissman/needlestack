import { collecting } from "../../observation.ts";
import { read as readLedger, type LedgerEntry } from "../../ledger.ts";
import { explain, runCapability } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const seconds = (ms: number) => (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);

const ENDINGS: Record<string, string> = {
  passed: "passed",
  failed: "failed",
  timeout: "timed out (its process group was killed)",
  signal: "killed by a signal, not a failing test",
  refused: "refused by the sandbox",
  cancelled: "cancelled",
  error: "could not run",
};

/** NS-372: a support run's receipt in words a person can act on; the same facts are in --json. */
export function lastReceipt(name: string, e: LedgerEntry | undefined): { lines: string[]; next: string } {
  const run = `hs ${name}`;
  const s = e?.support;
  if (!e || !s) return { lines: [`repo:${name} has not run here yet (no receipt in this clone).`], next: run };
  const dirty = e.revision.endsWith("+dirty") || (e.inputs ?? "").startsWith("dirty:");
  const code = s.exit_code != null && s.ending !== "passed" ? ` (exit ${s.exit_code})` : "";
  const lines = [
    `repo:${name}: ${ENDINGS[s.ending] ?? s.ending}${code}`,
    `  what: ${name}, definition ${s.definition}`,
    `  revision: ${e.revision.replace(/\+dirty$/, "")}${dirty ? ", with uncommitted changes (worktree dirty)" : ", worktree clean"}`,
    ...(s.inputs_digest ? [`  inputs: ${s.inputs_digest}`] : []),
    `  when: ${s.started_at}, ${seconds(s.duration_ms)}`,
    s.execution === "cached"
      ? `  ran: no, cached (a pass at the same inputs, taken ${s.cached_from?.at ?? "earlier"} at ${s.cached_from?.revision ?? "an earlier revision"})`
      : `  ran: yes, ${s.retries} retries (hs does not retry a support task)`,
  ];
  if (s.ending !== "passed" && s.tail?.length) lines.push(`  last ${s.tail.length} lines of output:`, ...s.tail.map((l) => `    ${l}`));
  const next = s.execution === "cached" ? `hs run repo:${name} --fresh` : run;
  return { lines, next };
}

/** NS-335: the schema number of `support NAME --last --json`. */
export const SUPPORT_SCHEMA = 1;

async function supportRun(call: Call): Promise<number | undefined> {
  const { action, name } = call;
  const ctx = collecting(await call.context());
  if (call.json && (!action || action === "list")) {
    const tasks = Object.entries(ctx.config.support ?? {}).map(([name, t]) => ({ name, description: t.description ?? null, command: t.command, script: t.script ?? null, heavy: !!t.heavy }));
    return console.log(JSON.stringify({ schema: SUPPORT_SCHEMA, tasks }, null, 2)), 0;
  }
  if (!action) {
    (await import("../_bare.ts")).supportOverview(ctx, command);
    return 0;
  }
  if (action === "list") {
    for (const [n, t] of Object.entries(ctx.config.support ?? {})) console.log(`${n}\t${t.description ?? ""}${t.script ? `  (from ${t.script})` : ""}`.trimEnd());
    return 0;
  }
  if (action === "slots") {
    const slots = await import("../../slots.ts");
    const dir = slots.slotsDir(ctx.config.machine, ctx.root);
    const states = slots.listSlots(dir, slots.slotCount(ctx.config.machine));
    const [left, first] = [slots.leftovers(), slots.goesFirst(dir)];
    if (call.json) {
      console.log(JSON.stringify({ schema: 1, dir, off: slots.slotsOff(), slots: states.map((x) => ({ slot: x.slot, held: x.held, ...(x.holder ?? {}), alive: x.alive ?? null })), first: first ?? null, leftovers: left }, null, 2));
      return 0;
    }
    console.log(`machine slots in ${dir}${slots.slotsOff() ? " (not taken here: CI or --pure)" : ""}${first ? `\n  next    the landing in ${first.root}  pid ${first.pid}  waiting for ${slots.span(Date.now() - first.started)}` : ""}`);
    for (const x of states) {
      const h = x.holder;
      console.log(!x.held ? `  slot ${x.slot}  free` : !h ? `  slot ${x.slot}  held (holder unreadable)` : `  slot ${x.slot}  held by ${h.task} in ${h.root}  pid ${h.pid}${h.host ? ` on ${h.host}` : ""}  for ${slots.span(Date.now() - h.started)}  ${x.alive === undefined ? "alive: unknown (other host)" : x.alive ? "alive" : "DEAD (cleared by the next run that waits)"}`);
    }
    if (left.length) console.log(`still running from a run that is gone (kill PID ends one):`);
    for (const l of left) console.log(`  pid ${l.pid}  for ${l.age}  ${l.command.slice(0, 160)}`);
    return 0;
  }
  if (action === "explain" && name) return explain(ctx, name, true);
  // hs support NAME --last: the last receipt for the task, from the local ledger (NS-372).
  if (action && call.o.flags.has("last")) {
    if (!ctx.config.support?.[action]) {
      console.error(`hs: no support task "${action}" (tasks: ${Object.keys(ctx.config.support ?? {}).join(", ") || "none declared"})`);
      return 2;
    }
    const e = readLedger(ctx.root).filter((x) => x.capability === `repo:${action}`).at(-1);
    const { lines, next } = lastReceipt(action, e);
    if (call.json) console.log(JSON.stringify({ schema: SUPPORT_SCHEMA, task: `repo:${action}`, receipt: e ?? null, next }, null, 2));
    else console.log([...lines, `  next: ${next}`].join("\n"));
    return 0;
  }
  // NS-328: hs support NAME [ARGS] runs the task, as hs NAME does.
  if (action && ctx.config.support?.[action]) return runCapability(ctx, `repo:${action}`, call.o, call.o.words.slice(2));
  // People and agents both guess hs support run NAME.
  if (action === "run" && name && ctx.config.support?.[name]) return runCapability(ctx, `repo:${name}`, call.o, call.o.words.slice(3));
  return undefined;
}

export const command: Command = {
  name: "support",
  group: "plumbing",
  family: "programs",
  order: 70,
  mode: "show",
  summary: "the repository's own tasks: support list, support explain NAME, support NAME --last, support slots",
  usage: ["support NAME [ARGS]", "support slots [--json]", "  the machine's slots for heavy tasks: free or held, by which task in which checkout, for how long, and whether the holder is alive; and what still runs from a run that is gone", "  run the task: [support.NAME] in .haystack, else an executable tracked file in script/ with a '# hs: DESCRIPTION' line (hs NAME is short for it unless a built-in has the name)", "support list", "support explain NAME", "support NAME --last [--json]", "  the last receipt for the task: what ran at which revision, its inputs, duration, whether cached, how it ended, the failure's tail and the next command"],
  booleans: ["last"],
  aspects: {},
  plumbing: { schema: SUPPORT_SCHEMA, json: "object", exits: { 0: "the last receipt is shown, or the task has not run here yet (receipt null)", 2: "no support task by that name, or not a use of the command (a message on stderr)" }, probe: ["support", "t", "--last"] },
  reads: ["config"],
  examples: ["support list", "support explain test", "support test --last"],
  see: ["run", "capabilities", "repo"],
  acts: ["run what .haystack declares"],
  run: supportRun,
};
