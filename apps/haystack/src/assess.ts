// Change assessment (NS-321): for a working tree, a branch or a pull request, four questions in plain words.
//
//   1. Which promises might this change affect?   a promise whose proof changed, or whose proof imports a changed file
//   2. What proves them?                          the proofs written beside each promise (tests, or a provider's)
//   3. What ran at this revision?                 proved here, failed here, or not run here (and when it last ran)
//   4. What changed that no promise covers?       code no proof reaches, named so a person can decide
//
// Then the smallest next command. The atlas calls promises pins; this report never needs the word.

import { generatedBy } from "./generated.ts";
import { dirtyProofInputs } from "./worktree.ts";
import { commandText, type AssessConfig } from "../../../packages/protocol/src/index.ts";
import type { Atlas } from "./atlas.ts";
import { readTimings } from "./lint.ts";
import { atlasPins } from "./pins.ts";
import { gitText } from "./git.ts";

export interface Promise_ {
  id: string;
  claim: string;
  capability: string;
  proofs: { file: string; test: string }[];
  /** Set when a provider vouches for it: the revision the provider's result was taken at. */
  provider?: { name: string; revision: string; holds: boolean; blind?: Blind };
}

/** Why a provider's result says nothing of a changed file, when it does not (NS-804): what it said was said before the edit, or it never reads the file. */
export type Blind = (file: string) => { says: string; next: string } | undefined;

export interface Run {
  current?: boolean;
  holds: boolean;
  revision: string;
  at: string;
}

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
  /** The specs of the promises affected and not proved: what --ids prints. */
  must_run: string[];
  /** Changed code that no proof reaches. */
  unclaimed: string[];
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
  return promises.filter((p) => open.has(p.id)).flatMap((p) => p.proofs.map((proof) => proof.file));
}

const TEST = /(\.|_)(test|spec)\.[a-z]+$|(^|\/)tests?\/|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/;
const CODE = /\.(m?[jt]sx?|cjs|mts|cts|py|go|rb|rs|java|kt|swift|c|cc|cpp|h)$/;
const TRACED = /\.(m?[jt]sx?|cjs|mts|cts)$/;

/** Every file one leads to through the graph, itself included. */
function reach(graph: Map<string, string[]>, from: string): Set<string> {
  const seen = new Set<string>([from]);
  const stack = [from];
  while (stack.length) for (const to of graph.get(stack.pop()!) ?? []) if (!seen.has(to)) (seen.add(to), stack.push(to));
  return seen;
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
  /** How these specs last ended, all of them, on the files as they are now; undefined where one did not run on these. */
  ended?: (specs: string[]) => "proved" | "failed" | undefined;
}): Assessment {
  const changed = new Set(input.changed);
  // Walked back from the few files that changed, not on from every proof.
  const importers = new Map<string, string[]>();
  for (const [from, tos] of input.graph) for (const to of tos) importers.get(to)?.push(from) ?? importers.set(to, [from]);
  const reachedBy = new Map([...changed].map((f) => [f, reach(importers, f)]));
  const affected: Affected[] = [];
  const must_run = new Set<string>();
  for (const p of input.promises) {
    const hits = new Set<string>();
    for (const { file } of p.proofs) for (const f of [file, ...changed]) if (reachedBy.get(f)?.has(file)) hits.add(f);
    if (!hits.size) continue;
    const blind = [...hits].map((f) => p.provider?.blind?.(f)).find((x) => x);
    const ended = blind && input.ended?.(p.proofs.map((x) => x.file));
    affected.push({ id: p.id, claim: p.claim, capability: p.capability, why: `${[...hits][0]} changed`, ...(ended ? { state: ended, says: ended === "proved" ? "its spec passed on the files as they are" : "its spec failed on the files as they are" } : blind ? { state: "not run" as const, says: blind.says } : stateOf(p, input)), ...(p.provider ? { provider: p.provider.name } : {}), ...(blind && !ended ? { next: blind.next } : {}) });
    if (affected.at(-1)!.state !== "proved") for (const proof of p.proofs) if (TEST.test(proof.file)) must_run.add(proof.file);
  }
  const order: Record<State, number> = { failed: 0, "not run": 1, proved: 2 };
  affected.sort((a, b) => order[a.state] - order[b.state] || a.id.localeCompare(b.id));
  // Code no proof reaches, among what changed: tests and docs are not code a promise covers.
  const proofs = input.promises.flatMap((p) => p.proofs.map((proof) => proof.file));
  const covered = { has: (f: string) => proofs.some((file) => reachedBy.get(f)!.has(file)) };
  const generated = new Map<string, string[]>();
  for (const f of input.changed) {
    const command = input.madeBy?.(f);
    if (command) generated.set(command, [...(generated.get(command) ?? []), f]);
  }
  const code = input.changed.filter((f) => !input.madeBy?.(f) && CODE.test(f) && !TEST.test(f) && (input.exists?.(f) ?? true));
  const unclaimed = code.filter((f) => TRACED.test(f) && !covered.has(f));
  const untraced = code.filter((f) => !TRACED.test(f) && !covered.has(f));
  const next = [...new Set(affected.filter((a) => a.state !== "proved").map((a) => a.next ?? (a.provider ? "hs verify" : "hs assess --run")))];
  return { base: input.base, revision: input.revision, changed: input.changed, affected, must_run: [...must_run].sort(), unclaimed, untraced, ...(generated.size ? { generated: [...generated].map(([command, files]) => ({ command, files })) } : {}), next };
}

function stateOf(p: Promise_, input: { revision: string; lastRun: (proof: { file: string; test: string }) => Run | undefined }): { state: State; says: string } {
  if (p.provider) {
    if (p.provider.revision !== input.revision) return { state: "not run", says: `${p.provider.name}'s proof is from ${p.provider.revision.slice(0, 7)}, not this revision` };
    return p.provider.holds ? { state: "proved", says: `proved by ${p.provider.name} at this revision` } : { state: "failed", says: `${p.provider.name} says it does not hold` };
  }
  const runs = p.proofs.map((proof) => input.lastRun(proof));
  const here = runs.filter((r): r is Run => !!r && r.revision === input.revision && r.current !== false);
  if (here.length === p.proofs.length) return here.every((r) => r.holds) ? { state: "proved", says: "proved at this revision" } : { state: "failed", says: "its proof failed at this revision" };
  const last = runs.filter((r): r is Run => !!r).sort((a, b) => b.at.localeCompare(a.at))[0];
  return { state: "not run", says: last ? last.revision === input.revision ? "not run against these inputs" : `not run here; last ran at ${last.revision.slice(0, 7)}` : "never run" };
}

/** Of each provider: what its last result cannot have seen of the edits no commit holds. A commit runs it again, whatever changed; an edit only if it says it reads the file. */
async function blindnessOf(ctx: import("./execute.ts").RunContext, results: { provider: string; at: string; input?: string }[], base?: string): Promise<Map<string, Blind>> {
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
      if (key && !reads(f)) return { says: `${name} does not read ${f}, so it says nothing of this edit`, next: `hs assess ${base ? `--base ${base} ` : ""}--ids | hs proofs run -` };
      // With nothing declared there is no key: a file no later than the run was there to be seen.
      return (key ? result.input === key : !later(f, result.at)) ? undefined : { says: `${name} said so before this edit`, next: "hs verify" };
    });
  }
  return out;
}

/** The promises an atlas holds, written and provided, with their proofs. */
export function promisesOf(atlas: Atlas, provided: { provider: string; revision: string; pins: { name: string; holds: boolean; capability: string; claim: string }[]; proofs: Record<string, { file: string; test: string }[]> }[] = [], blind: Map<string, Blind> = new Map()): Promise_[] {
  const written = atlasPins(atlas).map(({ capability, pin }) => ({ id: pin.id, claim: pin.claim, capability, proofs: pin.proofs }));
  const vouched = provided.flatMap((r) => r.pins.map((p) => ({ id: p.name, claim: p.claim, capability: p.capability, proofs: r.proofs[p.name] ?? [], provider: { name: r.provider, revision: r.revision, holds: p.holds, blind: blind.get(r.provider) } })));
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

const SHOWN = 8;

/** The assessment for a person: what it may affect, what proves it, what ran, what nothing covers, what to do. */
export function renderAssessment(a: Assessment): string {
  const out = [`Change since ${a.base.slice(0, 7)}: ${a.changed.length} file${a.changed.length === 1 ? "" : "s"}`, ""];
  if (!a.affected.length) out.push("No promise's proof is touched by this change.");
  else {
    out.push(`Promises it may affect (${a.affected.length})`);
    // Those with one reason are said together, a few of them, and the reason once.
    for (const [reason, same] of Map.groupBy(a.affected, (x) => `${x.why}; ${x.says}`)) {
      for (const x of same.slice(0, SHOWN)) out.push(`  ${MARK[x.state]} ${x.claim.length > 110 ? `${x.claim.slice(0, 109)}…` : x.claim}`);
      if (same.length > SHOWN) out.push(`  … and ${same.length - SHOWN} more (--json lists them all)`);
      out.push(`      ${reason}`);
    }
  }
  if (a.unclaimed.length) {
    out.push("", `Changed, and no promise's proof reaches it (${a.unclaimed.length})`);
    for (const f of a.unclaimed) out.push(`  ! ${f}`);
  }
  if (a.untraced.length) out.push("", `Changed, not traced (no import reader for its language): ${a.untraced.join(", ")}`);
  for (const g of a.generated ?? []) out.push("", `Generated: ${g.files.join(", ")}`, `  written by \`${g.command}\`: change what it reads and run it again; an edit made here is lost when it next runs`);
  if (a.lanes) out.push("", ...renderLanes(a.lanes));
  const open = a.affected.filter((x) => x.state !== "proved").length;
  out.push("", open ? `Next: ${a.next.join("  ·  ")}   (${open} not proved at this revision)` : a.affected.length ? "Every affected promise is proved at this revision." : "Nothing to run.");
  return out.join("\n");
}

/** Reads the repository and answers: changes since BASE, the atlas and providers, imports, and recorded runs. */
export async function gather(ctx: import("./execute.ts").RunContext, opts: { base?: string; run?: boolean } = {}): Promise<Assessment> {
  const { existsSync } = await import("node:fs");
  const { askOfChange, baseRef, changedFiles, mergeBase } = await import("./ci.ts");
  await askOfChange(ctx.root, baseRef(opts.base));
  const { readAtlas } = await import("./facts.ts");
  const { readRegister } = await import("./register.ts");
  const { importGraph } = await import("./boundaries.ts");
  const { readings } = await import("./measure.ts");
  const { runAtlasPins, runName, pinReadingMatches } = await import("./pins.ts");
  let base: string;
  try {
    base = mergeBase(ctx.root, baseRef(opts.base));
  } catch {
    // No remote to compare with: the uncommitted change.
    base = gitText(ctx.root, "rev-parse", "HEAD") || "HEAD";
  }
  const changed = changedFiles(ctx.root, base);
  const items = (await readRegister(ctx.root, ctx.config.register)).items;
  const { atlas, providers } = await readAtlas(ctx.root, ctx.config, items);
  // A test that runs a file reaches it as surely as one that imports it: a quoted path to a source file in the
  // repository (an end-to-end harness spawning "apps/x/src/cli.ts") is an edge too.
  const quoted: [from: string, to: string][] = [];
  const reads = (text: string) => [...new Set([...text.matchAll(/["'`]((?:[\w.-]+\/)+[\w.-]+\.(?:m?[jt]sx?|cts|mts))["'`]/g)].map((m) => m[1]!.replace(/^\.\//, "")))];
  const quotes = { by: `${reads}`, reads, each: (from: string, found: string[]) => void found.forEach((to) => quoted.push([from, to])) };
  const edges = await importGraph(ctx.root, { modules: {}, files: ["**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"], ignore: ["**/node_modules/**", "**/dist/**"] } as never, undefined, undefined, quotes);
  const graph = new Map<string, string[]>();
  const link = (from: string, to: string) => void (graph.get(from)?.push(to) ?? graph.set(from, [to]));
  for (const e of edges) link(e.from, e.to);
  for (const [from, to] of quoted) if (to !== from && !to.startsWith("../") && existsSync(`${ctx.root}/${to}`)) link(from, to);
  const promises = promisesOf(atlas, providers, await blindnessOf(ctx, providers, opts.base));
  let ended: Parameters<typeof assess>[0]["ended"];
  const answer = () => {
    const newest = new Map<string, Run>();
    const recorded = readings(ctx.root, { kind: "pin" });
    const inputs = recorded.length ? dirtyProofInputs(ctx.root, ctx.revision) : undefined;
    for (const r of recorded) if (r.holds !== undefined)
      newest.set(r.name, { holds: r.holds, revision: r.revision, at: r.at, current: pinReadingMatches(r, ctx.revision, inputs) });
    return assess({ base, revision: ctx.revision, changed, promises, graph, lastRun: (p) => newest.get(runName(p)), exists: (f) => existsSync(`${ctx.root}/${f}`), madeBy: generatedBy(ctx.config.land?.merge), ended });
  };
  // What a provider cannot have seen, a recorded run of the spec may have (hs proofs).
  const seen = async () => {
    const byId = new Map(promises.map((p) => [p.id, p.proofs.map((x) => x.file)]));
    const specs = [...new Set(answer().affected.flatMap((a) => (a.next ? byId.get(a.id)! : [])))];
    if (!specs.length) return;
    const told = await (await import("./asking.ts")).asked(ctx, "select file, state from spec where file in (select value from json_each($specs))", { specs: JSON.stringify(specs) });
    const states = new Map((told?.rows ?? []).map((r) => [r.file, r.state]));
    ended = (of) => (of.some((f) => states.get(f) === "failed") ? "failed" : of.length && of.every((f) => states.get(f) === "proved") ? "proved" : undefined);
  };
  await seen();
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
  const first = withLanes(answer());
  if (!opts.run) return first;
  // Run only the proofs that matter: the affected promises not yet proved at this revision, and never one the lanes defer.
  const allowed = first.lanes ? new Set(first.lanes.local.map((l) => l.file)) : undefined;
  const byId = new Map(promises.map((p) => [p.id, p]));
  const want = new Set(first.affected.filter((a) => a.state !== "proved" && !a.provider && (!allowed || byId.get(a.id)!.proofs.every((p) => allowed.has(p.file)))).map((a) => a.id));
  if (want.size) await runAtlasPins(ctx.root, atlas, ctx.revision, (_cap, pin) => want.has(pin.id));
  return withLanes(answer());
}
