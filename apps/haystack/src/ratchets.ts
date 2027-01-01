// Reads the ratchets: from their commands, from held numbers, from a support task or from a provider.

import type { HaystackConfig, Ratchet } from "../../../packages/protocol/src/index.ts";
import { noteRatchets } from "./anatomy.ts";
import { runCheck } from "./check-command.ts";
import { failsWithWhy } from "./flakes.ts";
import { existsSync } from "node:fs";
import { baselineIn, lostAt } from "./lost.ts";
import { cached, mistakenDirection, noBaseline, passFor, readings, recordReading } from "./measure.ts";
import { observing } from "./observation.ts";
import { against, judge, ratchetNotes, type RatchetResult } from "./ratchet-verdict.ts";
import { goneBaseline } from "./requirements.ts";
import { named, type RunContext } from "./run-context.ts";
import { factsOf } from "./run-facts.ts";
import { endedBy, lastNumber, why } from "./shell.ts";
import { since } from "./style.ts";
import { supportRun } from "./support-run.ts";
import { toolVersion } from "./version.ts";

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

/** Whether a number is not worth a run of its task. To write baselines one without any is read all the same, and one whose task keeps no pass, or it never would be (NS-1173). */
const isStill = async (ctx: RunContext, task: string, ratchet: Ratchet): Promise<boolean> =>
  ctx.still === "where kept" ? !!ctx.config.support![task]!.cache_inputs?.length && (await readBaseline(ctx.root, ratchet)) !== undefined : !!ctx.still;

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
  if (ctx.wanted ? await putOff(ctx, task, true) : (await isStill(ctx, task, ratchet)) && !(await keptPass(ctx, task))) {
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
  const kept = r.flakes ? undefined : (r.receipt?.outputs as { fails?: string[] } | undefined)?.fails;
  const each = failsWithWhy(kept ?? []);
  const failed = each.length ? { task: `repo:${task}`, fails: each.map((f) => f.line), ...(each.some((f) => f.why) ? { why: each.map((f) => f.why ?? "") } : {}) } : undefined;
  const gone = lostBaseline(ctx.root, ratchet);
  const unanswered = baseline === undefined && !gone ? noFirstReading(r.receipt?.exit_code, reading, `repo:${task}`) : undefined;
  if (unanswered) return fail(unanswered);
  recordReading(ctx.root, { kind: "ratchet", name, at: new Date().toISOString(), revision: ctx.revision, value: reading, cached: !!r.hit });
  if (gone) return { ...base, reading, status: "error", ...gone };
  return { ...base, ...against(base.compare, reading, baseline, !!r.hit), ...(failed ? { failed } : {}) };
}

/** A baseline that was committed and is gone (NS-390): never held, never re-adopted by --update. */
function lostBaseline(root: string, ratchet: Ratchet): { detail: string; lost: string } | undefined {
  const lost = ratchet.baseline ? lostAt(root, ratchet.baseline) : undefined;
  return lost ? { detail: `baseline lost: ${ratchet.baseline} was committed at ${lost}; restore it (git checkout ${lost} -- ${ratchet.baseline})`, lost } : undefined;
}

export async function readBaseline(root: string, ratchet: Ratchet): Promise<number | undefined> {
  if (!ratchet.baseline) return undefined;
  if (!existsSync(`${root}/${ratchet.baseline}`)) return undefined;
  const value = baselineIn<{ value?: number }>(root, ratchet.baseline);
  return typeof value.value === "number" ? value.value : undefined;
}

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
  return { ...base, ...against(base.compare, last.value!, baseline, true), detail: `recorded ${since(last.at)} ${at}, not run now (this command only reads); \`${refresh}\` refreshes it` };
}

/** NS-927: with a baseline a count may exit as it likes. A first one is taken only from a command that answered: 0, or 1 as grep's "none". */
const noFirstReading = (exit: number | undefined, reading: number, what = "the command"): string | undefined =>
  (exit ?? 0) > 1 ? `${what} exited ${exit} and there is no baseline yet, so ${reading} is not taken as a first reading (0 and 1 are)` : undefined;

/** NS-927: tsc and the linters exit above 1 when they count something, so it stays a reading; a command that broke does too, so it is said. */
const exitNote = (name: string, exit: number | undefined, reading: number, baseline: number | undefined): { note?: string } =>
  (exit ?? 0) > 1 && baseline !== undefined ? { note: `ratchet ${name}: its command exited ${exit}; its ${reading} was taken as the reading` } : {};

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
        const r = await runCheck(ctx, `ratchet ${name}'s command`, ratchet.command!, ratchet.timeout);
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
      const r = await runCheck(ctx, `ratchet ${name}`, command, ratchet.timeout);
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
    const gone = lostBaseline(ctx.root, ratchet);
    const baseline = await readBaseline(ctx.root, ratchet);
    const unanswered = baseline === undefined && !gone ? noFirstReading(result.exit, result.reading) : undefined;
    if (!unanswered) recordReading(ctx.root, { kind: "ratchet", name, at: new Date().toISOString(), revision: ctx.revision, value: result.reading, cached: hit });
    const refused = gone?.detail ?? unanswered;
    if (refused) out.push({ ...base, ...(gone ? { reading: result.reading, lost: gone.lost } : {}), status: "error", detail: refused, cached: hit });
    else out.push({ ...base, ...against(compare, result.reading, baseline, hit), ...exitNote(name, result.exit, result.reading, baseline) });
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
      out.push({ name, provider: r.provider, file: x.file, line: x.line, compare, ...against(compare, x.value, x.held) });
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
