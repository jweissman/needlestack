// Change assessment (NS-321): for a working tree, a branch or a pull request, four questions in plain words.
//
//   1. Which promises might this change affect?   a promise whose proof changed, or whose proof imports a changed file
//   2. What proves them?                          the proofs written beside each promise (tests, or a provider's)
//   3. What ran at this revision?                 proved here, failed here, or not run here (and when it last ran)
//   4. What changed that no promise covers?       code no proof reaches, named so a person can decide
//
// Then the smallest next command. The atlas calls promises pins; this report never needs the word.

import type { Atlas } from "./atlas.ts";
import { atlasPins } from "./pins.ts";

export interface Promise_ {
  id: string;
  claim: string;
  capability: string;
  proofs: { file: string; test: string }[];
  /** Set when a provider vouches for it: the revision the provider's result was taken at. */
  provider?: { name: string; revision: string; holds: boolean };
}

export interface Run {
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
  /** The provider that vouches for it, when one does: its proof runs with hs verify. */
  provider?: string;
}

export interface Assessment {
  base: string;
  revision: string;
  changed: string[];
  affected: Affected[];
  /** Changed code that no proof reaches. */
  unclaimed: string[];
  /** Changed code we cannot trace (no import reader for its language): named, not judged. */
  untraced: string[];
  next: string[];
}

const TEST = /(\.|_)(test|spec)\.[a-z]+$|(^|\/)tests?\/|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/;
const CODE = /\.(m?[jt]sx?|cjs|mts|cts|py|go|rb|rs|java|kt|swift|c|cc|cpp|h)$/;
const TRACED = /\.(m?[jt]sx?|cjs|mts|cts)$/;

/** Every file a file reaches through its imports, itself included. */
export function reach(graph: Map<string, string[]>, from: string): Set<string> {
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
}): Assessment {
  const changed = new Set(input.changed);
  const reached = new Map<string, Set<string>>();
  const reachOf = (file: string) => reached.get(file) ?? reached.set(file, reach(input.graph, file)).get(file)!;
  const affected: Affected[] = [];
  for (const p of input.promises) {
    let why: string | undefined;
    for (const proof of p.proofs) {
      if (changed.has(proof.file)) why ??= `${proof.file} changed`;
      else {
        const hit = [...reachOf(proof.file)].find((f) => changed.has(f));
        if (hit) why ??= `${hit} changed`;
      }
    }
    if (!why) continue;
    affected.push({ id: p.id, claim: p.claim, capability: p.capability, why, ...stateOf(p, input), ...(p.provider ? { provider: p.provider.name } : {}) });
  }
  const order: Record<State, number> = { failed: 0, "not run": 1, proved: 2 };
  affected.sort((a, b) => order[a.state] - order[b.state] || a.id.localeCompare(b.id));
  // Code no proof reaches, among what changed: tests and docs are not code a promise covers.
  const covered = new Set(input.promises.flatMap((p) => p.proofs.flatMap((proof) => [...reachOf(proof.file)])));
  const code = input.changed.filter((f) => CODE.test(f) && !TEST.test(f) && (input.exists?.(f) ?? true));
  const unclaimed = code.filter((f) => TRACED.test(f) && !covered.has(f));
  const untraced = code.filter((f) => !TRACED.test(f) && !covered.has(f));
  const next = [...new Set(affected.filter((a) => a.state !== "proved").map((a) => (a.provider ? "hs verify" : "hs assess --run")))];
  return { base: input.base, revision: input.revision, changed: input.changed, affected, unclaimed, untraced, next };
}

function stateOf(p: Promise_, input: { revision: string; lastRun: (proof: { file: string; test: string }) => Run | undefined }): { state: State; says: string } {
  if (p.provider) {
    if (p.provider.revision !== input.revision) return { state: "not run", says: `${p.provider.name}'s proof is from ${p.provider.revision.slice(0, 7)}, not this revision` };
    return p.provider.holds ? { state: "proved", says: `proved by ${p.provider.name} at this revision` } : { state: "failed", says: `${p.provider.name} says it does not hold` };
  }
  const runs = p.proofs.map((proof) => input.lastRun(proof));
  const here = runs.filter((r): r is Run => !!r && r.revision === input.revision);
  if (here.length === p.proofs.length) return here.every((r) => r.holds) ? { state: "proved", says: "proved at this revision" } : { state: "failed", says: "its proof failed at this revision" };
  const last = runs.filter((r): r is Run => !!r).sort((a, b) => b.at.localeCompare(a.at))[0];
  return { state: "not run", says: last ? `not run here; last ran at ${last.revision.slice(0, 7)}` : "never run" };
}

/** The promises an atlas holds, written and provided, with their proofs. */
export function promisesOf(atlas: Atlas, provided: { provider: string; revision: string; pins: { name: string; holds: boolean; capability: string; claim: string }[]; proofs: Record<string, { file: string; test: string }[]> }[] = []): Promise_[] {
  const written = atlasPins(atlas).map(({ capability, pin }) => ({ id: pin.id, claim: pin.claim, capability, proofs: pin.proofs }));
  const vouched = provided.flatMap((r) => r.pins.map((p) => ({ id: p.name, claim: p.claim, capability: p.capability, proofs: r.proofs[p.name] ?? [], provider: { name: r.provider, revision: r.revision, holds: p.holds } })));
  return [...written, ...vouched];
}

const MARK: Record<State, string> = { proved: "✓", failed: "✗", "not run": "?" };

/** The assessment for a person: what it may affect, what proves it, what ran, what nothing covers, what to do. */
export function renderAssessment(a: Assessment): string {
  const out = [`Change since ${a.base.slice(0, 7)}: ${a.changed.length} file${a.changed.length === 1 ? "" : "s"}`, ""];
  if (!a.affected.length) out.push("No promise's proof is touched by this change.");
  else {
    out.push(`Promises it may affect (${a.affected.length})`);
    for (const x of a.affected.slice(0, 30)) out.push(`  ${MARK[x.state]} ${x.claim}`, `      ${x.why}; ${x.says}`);
    if (a.affected.length > 30) out.push(`  … and ${a.affected.length - 30} more (--json lists them all)`);
  }
  if (a.unclaimed.length) {
    out.push("", `Changed, and no promise's proof reaches it (${a.unclaimed.length})`);
    for (const f of a.unclaimed) out.push(`  ! ${f}`);
  }
  if (a.untraced.length) out.push("", `Changed, not traced (no import reader for its language): ${a.untraced.join(", ")}`);
  const open = a.affected.filter((x) => x.state !== "proved").length;
  out.push("", open ? `Next: ${a.next.join("  ·  ")}   (${open} not proved at this revision)` : a.affected.length ? "Every affected promise is proved at this revision." : "Nothing to run.");
  return out.join("\n");
}

/** Reads the repository and answers: changes since BASE, the atlas and providers, imports, and recorded runs. */
export async function gather(ctx: import("./execute.ts").RunContext, opts: { base?: string; run?: boolean } = {}): Promise<Assessment> {
  const { existsSync } = await import("node:fs");
  const { changedFiles, mergeBase } = await import("./ci.ts");
  const { readAtlas } = await import("./facts.ts");
  const { readRegister } = await import("./register.ts");
  const { importGraph } = await import("./boundaries.ts");
  const { readings } = await import("./measure.ts");
  const { runAtlasPins, runName } = await import("./pins.ts");
  let base: string;
  try {
    base = mergeBase(ctx.root, opts.base ?? process.env.HAYSTACK_CI_BASE ?? "origin/main");
  } catch {
    // No remote to compare with: the uncommitted change.
    base = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: ctx.root }).stdout.toString().trim() || "HEAD";
  }
  const changed = changedFiles(ctx.root, base);
  const items = (await readRegister(ctx.root, ctx.config.register)).items;
  const { atlas, providers } = await readAtlas(ctx.root, ctx.config, items);
  const edges = await importGraph(ctx.root, { modules: {}, files: ["**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"], ignore: ["**/node_modules/**", "**/dist/**"] } as never);
  const graph = new Map<string, string[]>();
  for (const e of edges) graph.set(e.from, [...(graph.get(e.from) ?? []), e.to]);
  // A test that runs a file reaches it as surely as one that imports it: a quoted path to a source file in the
  // repository (an end-to-end harness spawning "apps/x/src/cli.ts") is an edge too.
  const { readFileSync } = await import("node:fs");
  for (const from of new Set(edges.map((e) => e.from))) {
    let text = "";
    try {
      text = readFileSync(`${ctx.root}/${from}`, "utf8");
    } catch {}
    for (const m of text.matchAll(/["'`]((?:[\w.-]+\/)+[\w.-]+\.(?:m?[jt]sx?|cts|mts))["'`]/g)) {
      const to = m[1]!.replace(/^\.\//, "");
      if (to !== from && !to.startsWith("../") && existsSync(`${ctx.root}/${to}`)) graph.set(from, [...(graph.get(from) ?? []), to]);
    }
  }
  const promises = promisesOf(atlas, providers);
  const answer = () => {
    const newest = new Map<string, Run>();
    for (const r of readings(ctx.root, { kind: "pin" })) if (r.holds !== undefined) newest.set(r.name, { holds: r.holds, revision: r.revision, at: r.at });
    return assess({ base, revision: ctx.revision, changed, promises, graph, lastRun: (p) => newest.get(runName(p)), exists: (f) => existsSync(`${ctx.root}/${f}`) });
  };
  const first = answer();
  if (!opts.run) return first;
  // Run only the proofs that matter: the affected promises not yet proved at this revision.
  const want = new Set(first.affected.filter((a) => a.state !== "proved" && !a.provider).map((a) => a.id));
  if (want.size) await runAtlasPins(ctx.root, atlas, ctx.revision, (_cap, pin) => want.has(pin.id));
  return answer();
}
