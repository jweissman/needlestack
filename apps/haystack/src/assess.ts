// Change assessment (NS-321): for a working tree, a branch or a pull request, four questions in plain words.
//
//   1. Which promises might this change affect?   a promise whose proof changed, or whose proof imports a changed file
//   2. What proves them?                          the proofs written beside each promise (tests, or a provider's)
//   3. What ran at this revision?                 proved here, failed here, or not run here (and when it last ran)
//   4. What changed that no promise covers?       code no proof reaches, named so a person can decide; and apart from it, code a proof reads and does not import
//
// Then the smallest next command. The atlas calls promises pins; this report never needs the word.

import { generatedBy } from "./generated.ts";
import { commandText, type AssessConfig } from "../../../packages/protocol/src/index.ts";
import type { Atlas } from "./atlas.ts";
import { keptTimes, readTimings } from "./lint.ts";
import { atlasPins } from "./pins.ts";
import { gitText } from "./git.ts";
import { headShaFromFiles, indexZ } from "./gitmemo.ts";
import { costOf, costSays, isSpec, proofWorkers, type Cost } from "./check.ts";
import { waiting } from "./phase.ts";
import { clause, listed } from "./frame.ts";
import { besideTests, nearTests } from "./near-tests.ts";
import { aboutTests, isTestFile } from "./source-reads.ts";

export interface Promise_ {
  id: string;
  claim: string;
  capability: string;
  proofs: { file: string; test: string }[];
  /** Set when a provider vouches for it: the revision the provider's result was taken at. */
  provider?: { name: string; revision: string; holds: boolean; blind?: Blind; /** It was made from the files it reads as they are now, whatever else was not committed then. */ now?: boolean };
}

/** Why a provider's result says nothing of a changed file, when it does not (NS-804): what it said was said before the edit, or it never reads the file. */
export type Blind = (file: string) => { says: string; next: string } | undefined;

export interface Run {
  current?: boolean;
  holds: boolean;
  revision: string;
  at: string;
}

/** What is recorded of one spec (hs proofs): whether the record holds all it read, how it stands on the files as they are and why, which changed file it read, if any, what else it is due for where no changed file accounts for it, and every changed file it opened. */
export interface Recorded { whole: boolean; state: "proved" | "failed" | "must run"; why?: string; because?: string; apart?: string; opened?: string[] }

export type State = "proved" | "failed" | "not run";

export interface Affected {
  id: string;
  claim: string;
  capability: string;
  /** Why it may be affected: its proof changed, or its proof imports a changed file. */
  why: string;
  state: State;
  /** In words: "proved at this revision", "its proof failed here", "not run here; last ran at abc1234". */
  says: string;
  /** The provider that vouches for it, when one does: its proof runs with hs verify, unless `next` says how. */
  provider?: string;
  next?: string;
}

export interface Assessment {
  base: string;
  revision: string;
  changed: string[];
  affected: Affected[];
  /** How the promises' specs were judged: by all that each read when it last ran, or, having no whole record, by what it imports (NS-834). */
  known: { recorded: number; imported: number };
  /** The specs of the promises affected and not proved: what --ids prints. */
  must_run: string[];
  /** What running them takes, by the times kept (NS-1027). */
  cost?: Cost;
  /** The tests no promise names that the change is likeliest to break: hs check --changed runs them too (NS-1174, near-tests.ts). */
  unnamed: string[];
  /** How many more it reaches, through other files: these are not run for it. */
  further: number;
  /** Those of them that no changed file accounts for, and what does: a file the change does not hold (a merge), what git or the environment says, a run that failed (NS-884). */
  apart: { spec: string; why: string }[];
  /** Providers with nothing that can be read here, and why: what their promises are is not known, so neither is what is affected (NS-827). */
  unread?: string[];
  /** Changed code that no proof imports, and none is recorded reading. */
  unclaimed: string[];
  /** Changed code that no proof imports and one is recorded reading, with the first that does. It may run the file or only look through it, and the record does not say which: so it is neither covered nor passed over (NS-1014). */
  only_read: { file: string; by: string }[];
  /** Changed code we cannot trace (no import reader for its language): named, not judged. */
  untraced: string[];
  /** Changed files a command writes (NS-371): the change belongs in what the command reads, never in the file. */
  generated?: { command: string; files: string[] }[];
  next: string[];
  /** Present when [assess] is declared: the specs to run here, the specs deferred, and the specs nobody has timed. */
  lanes?: LaneAdvice;
}

export interface LaneAdvice {
  ceiling: number;
  /** Specs in the local lane, timed, at or under the ceiling. */
  local: { file: string; seconds: number }[];
  /** Specs not to run here, with the reason: the lane policy gives them elsewhere, or they exceed the ceiling. */
  deferred: { file: string; lane: string; why: string }[];
  /** Local-lane specs with no recorded timing: named, never guessed. */
  untimed: { file: string }[];
  /** The one command that runs the local specs; absent when there are none or no test command is declared. */
  command?: string;
  /** The command that measures an untimed spec (its file name ends it); absent, with `measureWhy`, when it cannot be derived. */
  measure?: string;
  measureWhy?: string;
  /** Where measurements belong. */
  timings?: string;
  /** Said when the timings file is declared but missing or unreadable. */
  problem?: string;
}

/** Splits the specs a change would run into local, deferred and untimed, by the repository's lanes and recorded timings. */
export function laneAdvice(input: { specs: string[]; config: AssessConfig; seconds: Map<string, number>; testCommand?: string; problem?: string }): LaneAdvice {
  const ceiling = input.config.ceiling ?? 10;
  const globs = Object.entries(input.config.lanes ?? {}).filter(([, lane]) => typeof lane === "string").map(([g, lane]) => ({ glob: new Bun.Glob(g), g, lane: lane.trim() }));
  const local: LaneAdvice["local"] = [];
  const deferred: LaneAdvice["deferred"] = [];
  const untimed: LaneAdvice["untimed"] = [];
  for (const file of [...new Set(input.specs)].sort()) {
    const hit = globs.find((x) => x.glob.match(file));
    const lane = hit?.lane ?? "local";
    const t = input.seconds.get(file);
    if (lane !== "local") deferred.push({ file, lane, why: `lane ${lane} (${hit!.g}): policy gives it to ${lane === "ci" ? "CI" : `the ${lane} lane`}${t !== undefined ? `; recorded ${t}s` : ""}` });
    else if (t === undefined) untimed.push({ file });
    else if (t > ceiling) deferred.push({ file, lane: "ci", why: `recorded ${t}s, over the ${ceiling}s local ceiling` });
    else local.push({ file, seconds: t });
  }
  const advice: LaneAdvice = { ceiling, local, deferred, untimed, ...(input.config.timings ? { timings: input.config.timings } : {}), ...(input.problem ? { problem: input.problem } : {}) };
  const cmd = input.testCommand?.trim();
  if (cmd && local.length) advice.command = `${cmd} ${local.map((l) => `./${l.file}`).join(" ")}`;
  if (untimed.length) {
    if (cmd) advice.measure = `time ${cmd} ./<spec>`;
    else advice.measureWhy = "no [support.test] command is declared to derive a measuring command from";
  }
  return advice;
}

/** The spec files a change would run: the proofs of affected promises not yet proved, as test files this repository can run. */
export function specsOf(a: Assessment, promises: Promise_[]): string[] {
  const open = new Set(a.affected.filter((x) => x.state !== "proved" && !x.provider).map((x) => x.id));
  return promises.filter((p) => open.has(p.id)).flatMap((p) => p.proofs.map((proof) => proof.file)).filter((f) => !RUNS(f) || a.must_run.includes(f));
}

/** A proof this repository can run. One of bun's may have any name: a pin says that it is a test. */
const RUNS = (f: string) => aboutTests(f) || isSpec(f);
const CODE = /\.(m?[jt]sx?|cjs|mts|cts|py|go|rb|rs|java|kt|swift|c|cc|cpp|h)$/;
const TRACED = /\.(m?[jt]sx?|cjs|mts|cts)$/;

/** Every file one leads to through the graph, itself included. */
function reach(graph: Map<string, string[]>, from: string): Set<string> {
  const seen = new Set<string>([from]);
  const stack = [from];
  while (stack.length) for (const to of graph.get(stack.pop()!) ?? []) if (!seen.has(to)) (seen.add(to), stack.push(to));
  return seen;
}

/** The command that runs what must run, for the base that was asked about. */
const RERUN = (base?: string) => `hs assess ${base ? `--base ${base} ` : ""}--ids | hs proofs run -`;

/** Which changed files a spec is led to: by its whole record, or by its imports where it has none; and what else, that is no changed file, has left a whole record unproved. */
function ledTo(file: string, kept: Recorded | undefined, reachedBy: ReadonlyMap<string, Set<string>>): { hits: string[]; apart?: string } {
  const read = kept?.because ? [kept.because] : [];
  // A record that does not say everything is still sure of what it does say: a page read by an hs the spec started is no import of it (NS-877).
  if (!kept?.whole) return { hits: [...[file, ...reachedBy.keys()].filter((f) => reachedBy.get(f)?.has(file)), ...read] };
  const hits = reachedBy.has(file) ? [file] : read;
  // Left out, it would be taken for proved (NS-884).
  return { hits, ...(hits.length || !kept.apart ? {} : { apart: kept.apart }) };
}

/**
 * How a promise stands by the whole records of its specs. A spec passes though the test a claim names was renamed or skipped: then it proves nothing, and
 * to run it again would not help (NS-890).
 */
function byRecord(p: Promise_, whole: (Recorded | undefined)[], lastRun: (proof: Promise_["proofs"][number]) => Run | undefined): { state: State; says: string; without?: string } {
  if (whole.some((k) => k!.state === "failed")) return { state: "failed", says: "its spec failed on the files as they are" };
  if (!whole.every((k) => k!.state === "proved")) return { state: "not run", says: "its spec ran what changed" };
  const without = p.proofs.find((x) => { const r = lastRun(x); return r?.current && !r.holds; })?.test;
  if (without !== undefined) return { state: "not run", says: `its spec passed, but not "${without}": renamed or skipped, it proves nothing`, without };
  return { state: "proved", says: "its spec passed, and nothing it ran or read of that has changed" };
}

/** Code no proof reaches, among what changed: tests and docs are not code a promise covers, and what a command writes is that command's. */
function uncovered(input: Pick<Parameters<typeof assess>[0], "changed" | "madeBy" | "exists" | "recorded">, proofs: string[], reachedBy: ReadonlyMap<string, Set<string>>): Pick<Assessment, "unclaimed" | "only_read" | "untraced"> & { generated: Map<string, string[]> } {
  const generated = new Map<string, string[]>();
  for (const f of input.changed) {
    const command = input.madeBy?.(f);
    if (command) generated.set(command, [...(generated.get(command) ?? []), f]);
  }
  const readers = new Map<string, string>();
  for (const spec of [...new Set(proofs)].sort()) for (const f of input.recorded?.get(spec)?.opened ?? []) if (!readers.has(f)) readers.set(f, spec);
  const covered = (f: string) => proofs.some((file) => reachedBy.get(f)!.has(file));
  const bare = input.changed.filter((f) => !input.madeBy?.(f) && CODE.test(f) && !aboutTests(f) && (input.exists?.(f) ?? true) && !covered(f));
  return {
    unclaimed: bare.filter((f) => TRACED.test(f) && !readers.has(f)),
    only_read: bare.flatMap((file) => (readers.has(file) ? [{ file, by: readers.get(file)! }] : [])),
    untraced: bare.filter((f) => !TRACED.test(f) && !readers.has(f)),
    generated,
  };
}

/** The four answers, from the changed files, the promises, the import graph and the recorded runs. */
export function assess(input: {
  base: string;
  revision: string;
  changed: string[];
  promises: Promise_[];
  graph: Map<string, string[]>;
  /** The newest recorded run of one proof, if any. */
  lastRun: (proof: { file: string; test: string }) => Run | undefined;
  /** Whether a changed path still exists (a deleted file is not unclaimed code). */
  exists?: (file: string) => boolean;
  /** The command that writes a file, for one that is generated. */
  madeBy?: (file: string) => string | undefined;
  /** How these tests last ended, all of them, on the files as they are now; undefined where one did not run on these. */
  ended?: (proofs: Promise_["proofs"]) => "proved" | "failed" | undefined;
  /** The base as it was typed, for the command to run next. */
  asked?: string;
  /** What hs proofs has recorded of each spec. A whole record is what the spec read, so it is asked before the imports, which are what it might. */
  recorded?: ReadonlyMap<string, Recorded>;
  /** Every file git follows, and the time kept of each spec: for the tests no promise names. */
  files?: readonly string[];
  ms?: ReadonlyMap<string, number>;
}): Assessment {
  const changed = new Set(input.changed);
  // Walked back from the few files that changed, not on from every proof.
  const importers = new Map<string, string[]>();
  for (const [from, tos] of input.graph) for (const to of tos) importers.get(to)?.push(from) ?? importers.set(to, [from]);
  const reachedBy = new Map([...changed].map((f) => [f, reach(importers, f)]));
  const affected: Affected[] = [];
  const tests = [...new Set([...changed, ...input.graph.keys(), ...(input.files ?? [])])].filter((f) => isSpec(f) && isTestFile(f) && (input.exists?.(f) ?? true));
  const beside = besideTests({ changed: input.changed, tests, files: input.files ?? [], ms: input.ms ?? new Map(), workers: proofWorkers() });
  const must_run = new Set<string>();
  const apart = new Map<string, string>();
  // Of a promise's proofs, those that still stand as the files are need not run again (NS-940); all do where its provider says it does not hold.
  const toRun = (p: Promise_, all = false) => {
    for (const { file } of p.proofs) {
      const kept = input.recorded?.get(file);
      if (RUNS(file) && (all || !(kept?.whole && kept.state === "proved"))) must_run.add(file);
    }
  };
  for (const p of input.promises) {
    const hits = new Set<string>();
    for (const { file } of p.proofs) {
      const to = ledTo(file, input.recorded?.get(file), reachedBy);
      for (const f of to.hits) hits.add(f);
      // With no whole record nobody knows what it reads, and no import need say so: its package does (NS-1174).
      if (!to.hits.length && !input.recorded?.get(file)?.whole && beside.has(file)) hits.add(beside.get(file)!);
      if (to.apart) apart.set(file, to.apart);
    }
    const not = p.proofs.find((x) => apart.has(x.file));
    if (!hits.size && !not) continue;
    const why = hits.size ? `${[...hits][0]} changed` : apart.get(not!.file)!;
    const kept = p.proofs.map((x) => input.recorded?.get(x.file));
    const denied = p.provider && !p.provider.holds && isHere(p.provider, input.revision); // the provider's own no stands
    const whole = kept.filter((k) => k?.whole);
    // One whole record that says no is enough; to say yes, each must.
    if (!denied && whole.length && (whole.length === kept.length || whole.some((k) => k!.state !== "proved"))) {
      const { state, says, without } = byRecord(p, whole, input.lastRun);
      affected.push({ id: p.id, claim: p.claim, capability: p.capability, why, state, says, ...(p.provider ? { provider: p.provider.name } : {}), ...(state === "proved" ? {} : { next: without ? "hs pins" : RERUN(input.asked) }) });
      if (state !== "proved") toRun(p);
      continue;
    }
    const blind = [...hits].map((f) => p.provider?.blind?.(f)).find((x) => x);
    const ended = blind && input.ended?.(p.proofs);
    affected.push({ id: p.id, claim: p.claim, capability: p.capability, why, ...(ended ? { state: ended, says: ended === "proved" ? "its spec passed on the files as they are" : "its spec failed on the files as they are" } : blind ? { state: "not run" as const, says: blind.says } : stateOf(p, input)), ...(p.provider ? { provider: p.provider.name } : {}), ...(blind && !ended ? { next: blind.next } : {}) });
    if (affected.at(-1)!.state !== "proved") toRun(p, denied);
  }
  const order: Record<State, number> = { failed: 0, "not run": 1, proved: 2 };
  affected.sort((a, b) => order[a.state] - order[b.state] || a.id.localeCompare(b.id));
  const proofs = input.promises.flatMap((p) => p.proofs.map((proof) => proof.file));
  const { unclaimed, only_read, untraced, generated } = uncovered(input, proofs, reachedBy);
  const next = [...new Set(affected.filter((a) => a.state !== "proved").map((a) => a.next ?? (a.provider ? "hs verify" : "hs assess --run")))];
  const specs = [...new Set(proofs.filter(RUNS))];
  const whole = specs.filter((f) => input.recorded?.get(f)?.whole).length;
  const named = new Set(proofs);
  const reached = tests.filter((f) => !named.has(f) && ledTo(f, input.recorded?.get(f), reachedBy).hits.length);
  const { near, further } = nearTests({ changed, reached, beside: [...beside.keys()].filter((t) => !named.has(t)), graph: input.graph });
  return { base: input.base, revision: input.revision, changed: input.changed, affected, known: { recorded: whole, imported: specs.length - whole }, must_run: [...must_run].sort(), unnamed: near, further: further.length, apart: [...apart].filter(([spec]) => must_run.has(spec)).map(([spec, why]) => ({ spec, why })).sort((a, b) => a.spec.localeCompare(b.spec)), unclaimed, only_read, untraced, ...(generated.size ? { generated: [...generated].map(([command, files]) => ({ command, files })) } : {}), next };
}

/** Whether a provider said so of this revision: "+dirty" on one side alone says nothing of the files it reads. */
const isHere = (p: NonNullable<Promise_["provider"]>, revision: string): boolean => p.now || p.revision === revision;

function stateOf(p: Promise_, input: { revision: string; lastRun: (proof: { file: string; test: string }) => Run | undefined }): { state: State; says: string } {
  if (p.provider) {
    if (!isHere(p.provider, input.revision)) return { state: "not run", says: `${p.provider.name}'s proof is from ${p.provider.revision.slice(0, 7)}, not this revision` };
    return p.provider.holds ? { state: "proved", says: `proved by ${p.provider.name} at this revision` } : { state: "failed", says: `${p.provider.name} says it does not hold` };
  }
  const runs = p.proofs.map((proof) => input.lastRun(proof));
  const here = runs.filter((r): r is Run => !!r && (r.current ?? r.revision === input.revision));
  if (here.length === p.proofs.length) return here.every((r) => r.holds) ? { state: "proved", says: "proved at this revision" } : { state: "failed", says: "its proof failed at this revision" };
  const last = runs.filter((r): r is Run => !!r).sort((a, b) => b.at.localeCompare(a.at))[0];
  return { state: "not run", says: last ? last.revision === input.revision ? "not run against these inputs" : `not run here; last ran at ${last.revision.slice(0, 7)}` : "never run" };
}

/** Of each provider: what its last result cannot have seen of the edits no commit holds. A commit runs it again, whatever changed; an edit only if it says it reads the file. */
async function blindnessOf(ctx: import("./run-context.ts").RunContext, results: { provider: string; at: string; input?: string }[], base?: string): Promise<Map<string, Blind>> {
  const out = new Map<string, Blind>();
  if (!ctx.revision.endsWith("+dirty")) return out;
  const { changedFiles } = await import("./ci.ts");
  const { providerKey, providersOf } = await import("./providers.ts");
  const { statSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const edited = new Set(changedFiles(ctx.root, "HEAD"));
  const later = (f: string, at: string) => ((statSync(`${ctx.root}/${f}`, { throwIfNoEntry: false }) ?? statSync(`${ctx.root}/${dirname(f)}`, { throwIfNoEntry: false }))?.mtimeMs ?? Infinity) > Date.parse(at);
  for (const [name, p] of providersOf(ctx.config)) {
    const result = results.find((r) => r.provider === name);
    if (!result) continue;
    const key = await providerKey(ctx.root, name, p, ctx.revision);
    const globs = (p.inputs ?? []).map((g) => ({ not: g.startsWith("!"), glob: new Bun.Glob(g.replace(/^!/, "")) }));
    const reads = (f: string) => globs.some((g) => !g.not && g.glob.match(f)) && !globs.some((g) => g.not && g.glob.match(f));
    out.set(name, (f) => {
      if (!edited.has(f)) return undefined;
      if (key && !reads(f)) return { says: `${name} does not read ${f}, so it says nothing of this edit`, next: RERUN(base) };
      // With nothing declared there is no key: a file no later than the run was there to be seen.
      return (key ? result.input === key : !later(f, result.at)) ? undefined : { says: `${name} said so before this edit`, next: "hs verify" };
    });
  }
  return out;
}

/** The providers whose kept result was made from the files they say they read as those are now. One that names no files is judged by its revision alone. */
async function madeFromThese(ctx: import("./run-context.ts").RunContext, results: import("./providers.ts").ProviderResult[]): Promise<Set<string>> {
  const { providersOf } = await import("./providers.ts");
  const { sameInputs } = await import("./staleness.ts");
  const out = new Set<string>();
  for (const [name, p] of providersOf(ctx.config)) {
    const result = results.find((r) => r.provider === name);
    if (result && p.inputs?.length && (await sameInputs(ctx.root, name, p, result))) out.add(name);
  }
  return out;
}

/** The promises an atlas holds, written and provided, with their proofs. */
export function promisesOf(atlas: Atlas, provided: { provider: string; revision: string; pins: { name: string; holds: boolean; capability: string; claim: string }[]; proofs: Record<string, { file: string; test: string }[]> }[] = [], blind: Map<string, Blind> = new Map(), now: Set<string> = new Set()): Promise_[] {
  const written = atlasPins(atlas).map(({ capability, pin }) => ({ id: pin.id, claim: pin.claim, capability, proofs: pin.proofs }));
  const vouched = provided.flatMap((r) => r.pins.map((p) => ({ id: p.name, claim: p.claim, capability: p.capability, proofs: r.proofs[p.name] ?? [], provider: { name: r.provider, revision: r.revision, holds: p.holds, blind: blind.get(r.provider), now: now.has(r.provider) } })));
  return [...written, ...vouched];
}

const MARK: Record<State, string> = { proved: "✓", failed: "✗", "not run": "?" };

function renderLanes(l: LaneAdvice): string[] {
  const out = [`Run locally (lane local, timed, at most ${l.ceiling}s)`];
  if (l.problem) out.push(`  ! ${l.problem}`);
  if (!l.local.length) out.push("  nothing");
  for (const x of l.local) out.push(`  ${x.file}  ${x.seconds}s`);
  if (l.command) out.push(`  command: ${l.command}`);
  if (l.deferred.length) {
    out.push("", `Deferred, not for here (${l.deferred.length})`);
    for (const x of l.deferred) out.push(`  ${x.file}: ${x.why}`);
  }
  if (l.untimed.length) {
    out.push("", `No timing recorded (${l.untimed.length}); not proposed until measured`);
    for (const x of l.untimed) out.push(`  ${x.file}`);
    out.push(l.measure ? `  measure each with: ${l.measure}${l.timings ? `, then record the seconds in ${l.timings}` : "; set [assess] timings to a JSON map to record them"}` : `  cannot say how to measure: ${l.measureWhy}`);
  }
  return out;
}

const SHOWN = 6;
/** How many reasons a page gives, each with its few. */
const REASONS = 2;

/** The assessment for a person: what it may affect, what proves it, what ran, what nothing covers, what to do. */
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What the answer rests on, so that a guess is not read as a finding. `told`: the page says itself what to run, and that it is recorded. */
export const KNOWN = ({ recorded, imported }: Assessment["known"], told = false): string =>
  told && imported ? KNOWN({ recorded, imported }).replace(/ To record .*$/, "") : !imported ? `Judged by what each of the ${recorded} specs read when it last ran.` : !recorded ? `Judged by imports alone, which reach far more than a spec uses. To record what each one reads: hs check --changed`
  : `Judged by what ${recorded} specs read when they last ran, and by the imports of ${imported} with no whole record. To record them: hs check --changed`;

export function renderAssessment(a: Assessment): string {
  const cost = a.cost && costSays(a.cost);
  const out = [`ASSESS  ${many(a.changed.length, "file")} changed since ${a.base.slice(0, 7)}`, ""];
  if (a.unread) out.push(...a.unread.map((u) => `Not known: what it affects of the promises of ${u}`));
  if (!a.affected.length) out.push(...(a.unread ? [] : ["No promise's proof is touched by this change."]));
  else {
    const again = a.affected.filter((x) => x.state !== "proved").length;
    out.push(`Promises to prove again: ${again}${a.must_run.length ? `, by ${many(a.must_run.length, "spec")}` : ""}${a.affected.length > again ? ` · reached and still proved: ${a.affected.length - again}` : ""}`);
    // Those with one reason are said together, a few of them, and the reason once: what failed first, and as many reasons as a screen has room for (NS-944).
    const failed = (same: Affected[]) => same.some((x) => x.state === "failed");
    const reasons = [...Map.groupBy(a.affected, (x) => `${x.why}; ${x.says}`)].sort((x, y) => Number(failed(y[1])) - Number(failed(x[1])));
    const told = reasons.slice(0, reasons.length === REASONS + 1 ? REASONS + 1 : REASONS);
    const most = Math.max(2, Math.floor(SHOWN / told.length));
    for (const [reason, same] of told) {
      for (const x of listed(same, (x) => `${MARK[x.state]} ${clause(x.claim, 110)}`, "assess --json lists them all", { most })) out.push(`  ${x}`);
      out.push(`      ${reason}`);
    }
    if (told.length < reasons.length) out.push(`  … and ${reasons.slice(told.length).reduce((n, [, same]) => n + same.length, 0)} for ${reasons.length - told.length} other reasons: hs assess --json lists them all`);
  }
  if (a.changed.length && a.known.recorded + a.known.imported) out.push("", KNOWN(a.known, !!cost));
  if (a.unnamed.length + a.further) out.push("", `Of the tests no promise names: ${a.unnamed.length} close to the change, which hs check --changed runs too${a.further ? ` · ${a.further} it reaches through other files, which it does not` : ""}`);
  if (a.unclaimed.length) {
    out.push("", `Changed, and no promise's proof imports or reads it (${a.unclaimed.length})`);
    for (const l of listed(a.unclaimed, (f) => `! ${f}`, "assess --json lists them all", { most: 4 })) out.push(`  ${l}`);
  }
  if (a.only_read.length) {
    out.push("", `Changed, and a promise's proof reads it but imports it nowhere: it may only look through it (${a.only_read.length})`);
    for (const l of listed(a.only_read, (r) => `· ${r.file}  read by ${r.by}`, "assess --json lists them all", { most: 2 })) out.push(`  ${l}`);
  }
  if (a.untraced.length) out.push("", `Changed, not traced (no import reader for its language): ${a.untraced.join(", ")}`);
  for (const g of a.generated ?? []) out.push("", `Generated: ${g.files.join(", ")}`, `  written by \`${g.command}\`: change what it reads and run it again; an edit made here is lost when it next runs`);
  if (a.lanes) out.push("", ...renderLanes(a.lanes));
  const open = a.affected.filter((x) => x.state !== "proved").length;
  out.push("", open ? `Next: ${a.next.join("  ·  ")}   (${open} not proved at this revision)` : a.affected.length ? "Every affected promise is proved at this revision." : a.unread ? "Next: hs verify, which runs the provider" : "Nothing to run.");
  if (open && cost) out.push(`  that takes ${cost.takes}`, `Or first, in a minute: ${cost.instead}`);
  return out.join("\n");
}

type Gathered = { change: Assessment; /** The time kept of each spec, in milliseconds. */ ms: Map<string, number> };
/** Reads the repository and answers: changes since BASE, the atlas and providers, imports, and recorded runs. */
export const gather = async (ctx: import("./run-context.ts").RunContext, opts: { base?: string; run?: boolean } = {}): Promise<Assessment> => (await gatherTimed(ctx, opts)).change;
export const gatherTimed = (ctx: import("./run-context.ts").RunContext, opts: { base?: string; run?: boolean } = {}): Promise<Gathered> =>
  waiting("reading what the change reaches", () => gathered(ctx, opts));

async function gathered(ctx: import("./run-context.ts").RunContext, opts: { base?: string; run?: boolean }): Promise<Gathered> {
  const { existsSync } = await import("node:fs");
  const { baseRef, mergeBase } = await import("./ci.ts");
  // With no base asked for, the change is since the trunk, as hs repo at-stake counts it: a trunk that hs lands on is often ahead of origin/main.
  const { askOfChange, askOfTrunk, changesSince, noBase } = await import("./git-trunk.ts");
  const given = opts.base || process.env.HAYSTACK_CI_BASE ? baseRef(opts.base) : undefined;
  const ref = given ?? (await askOfTrunk(ctx.root, ctx.config.land?.trunk));
  if (given) await askOfChange(ctx.root, given);
  const { readAtlas } = await import("./facts.ts");
  const { unreadProviders } = await import("./register-unread.ts");
  const { readRegister } = await import("./register.ts");
  const { leadsOf } = await import("./leads.ts");
  const { endings, passedNow, runAtlasPins } = await import("./pins.ts");
  // Compared with HEAD instead, what was committed would be passed over in silence.
  const no = given ? undefined : noBase(ctx.root, ref);
  if (no) throw new Error(`${no}, or --base REF; --base HEAD asks of what is not committed`);
  const base = (headShaFromFiles(ctx.root) ?? gitText(ctx.root, "rev-parse", "--verify", "--quiet", "HEAD")) ? mergeBase(ctx.root, ref) : "HEAD";
  const changes = changesSince(ctx.root, base);
  const changed = [...changes.keys()].sort();
  const items = (await readRegister(ctx.root, ctx.config.register)).items;
  const { atlas, providers } = await readAtlas(ctx.root, ctx.config, items);
  // A test that runs a file reaches it as surely as one that imports it: a quoted path to a file in the repository (an end-to-end harness
  // spawning "apps/x/src/cli.ts") is an edge too.
  const graph = new Map<string, string[]>();
  for (const { from, to } of await leadsOf(ctx.root)) void (graph.get(from)?.push(to) ?? graph.set(from, [to]));
  const promises = promisesOf(atlas, providers, await blindnessOf(ctx, providers, opts.base), await madeFromThese(ctx, providers));
  const { asked } = await import("./asking.ts");
  const { RECORDED } = await import("./stake-reports.ts");
  const told = await asked(ctx, RECORDED, { changed: JSON.stringify(Object.fromEntries(changes)) });
  const recorded = new Map((told?.rows ?? []).map((r) => [String(r.file), { whole: r.record === "whole", state: r.state as Recorded["state"], ...(r.why ? { why: String(r.why) } : {}), ...(r.because ? { because: String(r.because) } : {}), ...(r.apart ? { apart: String(r.apart) } : {}), ...(r.opened ? { opened: JSON.parse(String(r.opened)) as string[] } : {}) }]));
  // Its last run here, else what the repository keeps.
  const ms = new Map([...(await keptTimes(ctx.root, ctx.config.assess?.timings)).seconds].map(([s, sec]) => [s, sec * 1000]));
  for (const r of told?.rows ?? []) if (r.ms) ms.set(String(r.file), Number(r.ms));
  const answer = async () => {
    const ending = await endings(ctx.root, ctx.revision, promises.flatMap((p) => p.proofs));
    const lastRun = (p: { file: string; test: string }): Run | undefined => {
      const e = ending(p);
      return e && { holds: e.ended === "passed", revision: e.revision, at: e.at, current: e.now };
    };
    // What a provider cannot have seen, a recorded run of the spec may have (hs proofs).
    const ended: Parameters<typeof assess>[0]["ended"] = (of) => (of.some((p) => ending(p)?.now && ending(p)!.ended === "failed") ? "failed" : of.length && of.every((p) => passedNow(ending(p))) ? "proved" : undefined);
    return assess({ base, revision: ctx.revision, changed, promises, graph, lastRun, exists: (f) => existsSync(`${ctx.root}/${f}`), madeBy: generatedBy(ctx.config.land?.merge), ended, recorded, asked: opts.base, files: indexZ(ctx.root).map(([path]) => path), ms });
  };
  // NS-370: with [assess] declared, the repository's lanes and timings decide what runs here.
  const cfg = ctx.config.assess;
  let timed: { seconds: Map<string, number>; problem?: string } = { seconds: new Map() };
  if (cfg?.timings) timed = await readTimings(ctx.root, cfg.timings);
  const withLanes = (a: Assessment): Assessment => {
    if (!cfg) return a;
    const lanes = laneAdvice({ specs: specsOf(a, promises), config: cfg, seconds: timed.seconds, testCommand: ctx.config.support?.test?.command === undefined ? undefined : commandText(ctx.config.support.test.command), ...(timed.problem ? { problem: timed.problem } : {}) });
    const local = lanes.local.length ? [`hs assess --run`] : [];
    // Never offer the plain run when nothing affected may run here.
    return { ...a, lanes, next: a.next.filter((n) => n !== "hs assess --run").concat(local) };
  };
  const unread = unreadProviders();
  const known = (a: Assessment): Assessment => (unread.length ? { ...a, unread, next: ["hs verify", ...a.next.filter((n) => n !== "hs verify")] } : a);
  const costed = (a: Assessment): Assessment => (a.must_run.length ? { ...a, cost: costOf(a.must_run, ms, proofWorkers()) } : a);
  const first = costed(known(withLanes(await answer())));
  if (!opts.run) return { change: first, ms };
  // Run only the proofs that matter: the affected promises not yet proved at this revision, and never one the lanes defer.
  const allowed = first.lanes ? new Set(first.lanes.local.map((l) => l.file)) : undefined;
  const byId = new Map(promises.map((p) => [p.id, p]));
  const want = new Set(first.affected.filter((a) => a.state !== "proved" && !a.provider && (!allowed || byId.get(a.id)!.proofs.every((p) => allowed.has(p.file)))).map((a) => a.id));
  if (want.size) await runAtlasPins(ctx.root, atlas, ctx.revision, (_cap, pin) => want.has(pin.id));
  return { change: costed(known(withLanes(await answer()))), ms };
}
