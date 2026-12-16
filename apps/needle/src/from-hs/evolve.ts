// hs evolve: an evolutionary cycle for the agent brief. N variants of the brief, each a set of named genes (prompt
// fragments), work the same item at once, each in its own lane, on the cheapest profile (the local model by
// default). Each worktree is scored the same way:
//   - the profile's gates (typecheck, tests, verify);
//   - a hidden acceptance test the agents never saw (a judge, kept in .git/haystack/judges/ITEM.test.ts);
//   - whether a test changed, and how small the diff is.
// The ranking is kept in .git/haystack/evolution.ndjson. The next cycle starts from the winner and mutates it (one
// gene added or dropped per variant). A winner can be promoted: `[work] genes = [...]` in .haystack, which hs work
// puts at the top of every brief. A recurring bootstrap: one cycle a night on a fresh item.
//
// The agents get no more than hs work gives them: the same profile, permissions, lanes and gates.

import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { agentRun, type ActorIO } from "./actor.ts";
import type { RunContext } from "../../../haystack/src/execute.ts";
import { newLane, readLanes, removeLane } from "../../../haystack/src/lanes.ts";
import { workBrief } from "./work.ts";
import { GENES, goalWith } from "./genes.ts";
import { localState } from "../../../haystack/src/ledger.ts";

export { GENES, goalWith };

export interface Variant {
  id: string;
  genes: string[];
}

export interface Scored extends Variant {
  lane: string;
  path: string;
  status: string;
  gates: { name: string; status: string }[];
  judge?: { pass: number; fail: number };
  files: number;
  lines: number;
  testTouched: boolean;
  minutes: number;
  score: number;
  why: string[];
}

/** A small deterministic random source, so a cycle can be replayed. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/** N variants: the parent first (unchanged), then single mutations of it, then random pairs. */
export function variants(n: number, parent: string[] = [], seed = 7): Variant[] {
  const pool = Object.keys(GENES);
  const rand = rng(seed);
  const out: Variant[] = [{ id: "v0", genes: [...parent] }];
  const key = (g: string[]) => [...g].sort().join("+");
  const seen = new Set([key(parent)]);
  const push = (g: string[]) => {
    if (out.length < n && !seen.has(key(g))) (seen.add(key(g)), out.push({ id: `v${out.length}`, genes: g }));
  };
  // Mutations: add one gene the parent lacks, or drop one it has.
  for (const g of pool) if (!parent.includes(g)) push([...parent, g]);
  for (const g of parent) push(parent.filter((x) => x !== g));
  for (let guard = 0; out.length < n && guard < 200; guard++) {
    const a = pool[Math.floor(rand() * pool.length)]!;
    const b = pool[Math.floor(rand() * pool.length)]!;
    push([...new Set([...parent, a, b])]);
  }
  return out;
}

const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" }).stdout.toString();

/** What a worktree is worth: the judge most, then the gates, then a test and a small diff. */
export function score(s: Pick<Scored, "gates" | "judge" | "files" | "lines" | "testTouched">): { score: number; why: string[] } {
  if (!s.files) return { score: 0, why: ["changed nothing"] };
  const why: string[] = [];
  let n = 0;
  if (s.judge) {
    const total = s.judge.pass + s.judge.fail;
    const part = total ? s.judge.pass / total : 0;
    n += 60 * part;
    why.push(`judge ${s.judge.pass}/${total}`);
  }
  const passed = s.gates.filter((g) => g.status === "passed").length;
  if (s.gates.length) {
    n += (25 * passed) / s.gates.length;
    why.push(`gates ${passed}/${s.gates.length}`);
  }
  if (s.testTouched) (n += 10), why.push("a test changed");
  // A small diff is easier to review: full marks under 80 changed lines, none past 400.
  const small = Math.max(0, Math.min(1, (400 - s.lines) / 320));
  n += 5 * small;
  why.push(`${s.lines} lines in ${s.files} file${s.files === 1 ? "" : "s"}`);
  return { score: Math.round(n * 10) / 10, why };
}

/** Runs the judge in a worktree: copies it in next to the code it tests, runs it, takes it out again. */
export function judge(laneDir: string, judgeFile: string, into: string): { pass: number; fail: number } {
  const target = join(laneDir, into, `judge-${basename(judgeFile)}`);
  copyFileSync(judgeFile, target);
  try {
    const r = Bun.spawnSync(["bun", "test", target], { cwd: laneDir, stderr: "pipe", stdout: "pipe", env: { ...process.env, NO_COLOR: "1" } });
    const text = r.stdout.toString() + r.stderr.toString();
    return { pass: Number(/(\d+) pass/.exec(text)?.[1] ?? 0), fail: Number(/(\d+) fail/.exec(text)?.[1] ?? (r.exitCode ? 1 : 0)) };
  } finally {
    rmSync(target, { force: true });
  }
}

export interface EvolveOptions {
  item: string;
  n?: number;
  /** How many agents think at once (the local model serves them all). */
  parallel?: number;
  profile?: string;
  /** Genes to start from; default: the last cycle's winner for this item, else [work] genes, else none. */
  parent?: string[];
  /** Where the judge runs (default: the directory of the file the item points at, or apps/haystack/src). */
  judgeDir?: string;
  timeoutSec?: number;
  seed?: number;
  /** Keep every lane (default: keep the best, remove the rest). */
  keepAll?: boolean;
}

export const evolutionLog = (root: string) => localState(root, "evolution.ndjson");

export function readEvolution(root: string): (Scored & { cycle: string; item: string; at: string })[] {
  const f = evolutionLog(root);
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

/** One cycle. Returns the variants, best first. */
export async function evolve(ctx: RunContext, o: EvolveOptions, io: ActorIO): Promise<{ cycle: string; ranked: Scored[] }> {
  const profile = o.profile ?? (ctx.config.work?.ladder?.[0] as string | undefined) ?? "local";
  if (!ctx.config.agent?.[profile]) throw new Error(`no [agent.${profile}] profile`);
  const history = readEvolution(ctx.root).filter((r) => r.item === o.item);
  const lastWinner = history.length ? history.filter((r) => r.cycle === history.at(-1)!.cycle).sort((a, b) => b.score - a.score)[0]?.genes : undefined;
  const parent = o.parent ?? lastWinner ?? ((ctx.config.work as { genes?: string[] } | undefined)?.genes ?? []);
  const cycle = `${o.item}-c${new Set(history.map((r) => r.cycle)).size + 1}`;
  const vs = variants(o.n ?? 10, parent, o.seed ?? history.length + 7);
  const brief = await workBrief(ctx, o.item);
  const judgeFile = localState(ctx.root, "judges", `${o.item}.test.ts`);
  const judgeDir = o.judgeDir ?? "apps/haystack/src";
  // A shorter leash than hs work: a variant that cannot do it in this time is not the one we want.
  const config = { ...ctx.config, agent: { ...ctx.config.agent, [profile]: { ...ctx.config.agent![profile]!, timeout: o.timeoutSec ?? 900 } } };
  const run = async (v: Variant): Promise<Scored> => {
    const id = `${cycle}-${v.id}`.toLowerCase();
    if ((await readLanes(ctx.root)).some((l) => l.id === id)) await removeLane(ctx.root, id, { force: true, deleteBranch: true, discard: true });
    const lane = await newLane(ctx.root, id, { item: o.item, trunk: ctx.config.land?.trunk, cloneUnderMb: ctx.config.land?.clone_under_mb, lanesRoot: ctx.config.lanes?.root });
    const started = Date.now();
    io.emit({ type: "event", run: id, seq: 0, kind: "notice", at: new Date().toISOString(), message: `${v.id} [${v.genes.join(", ") || "baseline"}] starts in ${lane.path}` });
    // Every event the agent makes goes to a log beside the evolution record, to read what it did and why.
    const log = join(dirname(evolutionLog(ctx.root)), "evolution", `${id}.log`);
    mkdirSync(dirname(log), { recursive: true });
    appendFileSync(log, `# ${id} [${v.genes.join(", ") || "baseline"}]\n\n${goalWith(v.genes, brief)}\n\n# events\n`);
    const r = await agentRun({ ...ctx, config }, { lane: lane.id, profile, goal: goalWith(v.genes, brief) }, { ...io, emit: (e) => appendFileSync(log, `${e.at.slice(11, 19)} ${e.kind} ${e.message ?? ""}\n`) });
    const out = r.outputs as { gates?: { name: string; status: string }[] };
    git(lane.path, "add", "-A");
    const numstat = git(lane.path, "diff", "--cached", "--numstat", lane.base).trim().split("\n").filter(Boolean);
    const files = numstat.map((l) => l.split("\t")[2]!);
    const lines = numstat.reduce((n, l) => n + (Number(l.split("\t")[0]) || 0) + (Number(l.split("\t")[1]) || 0), 0);
    const j = existsSync(judgeFile) && files.length ? judge(lane.path, judgeFile, judgeDir) : existsSync(judgeFile) ? { pass: 0, fail: 1 } : undefined;
    const parts = { gates: out.gates ?? [], judge: j, files: files.length, lines, testTouched: files.some((f) => /\.test\.ts$/.test(f)) };
    const { score: n, why } = score(parts);
    appendFileSync(log, `\n# result\n${JSON.stringify({ status: r.status, ...parts, reason: (r.outputs as { reason?: string }).reason, summary: String((r.outputs as { summary?: string }).summary ?? "").slice(0, 2000) })}\n`);
    const s: Scored = { ...v, lane: lane.id, path: lane.path, status: r.status, ...parts, minutes: Math.round((Date.now() - started) / 6000) / 10, score: n, why };
    mkdirSync(dirname(evolutionLog(ctx.root)), { recursive: true });
    appendFileSync(evolutionLog(ctx.root), `${JSON.stringify({ at: new Date().toISOString(), cycle, item: o.item, profile, ...s })}\n`);
    io.emit({ type: "event", run: id, seq: 1, kind: "finding", at: new Date().toISOString(), message: `${v.id} scored ${n} (${why.join(", ")}) in ${s.minutes} min` });
    return s;
  };
  // A few at a time: the local model is one server.
  const results: Scored[] = [];
  const queue = [...vs];
  await Promise.all(
    [...Array(Math.max(1, Math.min(o.parallel ?? 3, vs.length)))].map(async () => {
      for (let v = queue.shift(); v; v = queue.shift()) results.push(await run(v).catch((e) => ({ ...v!, lane: "", path: "", status: "error", gates: [], files: 0, lines: 0, testTouched: false, minutes: 0, score: 0, why: [(e as Error).message] })));
    }),
  );
  const ranked = results.sort((a, b) => b.score - a.score || a.lines - b.lines);
  // Keep the best worktree for a person to look at; the rest go.
  if (!o.keepAll) for (const s of ranked.slice(1)) if (s.lane) await removeLane(ctx.root, s.lane, { force: true, deleteBranch: true, discard: true }).catch(() => {});
  return { cycle, ranked };
}

export function renderEvolution(cycle: string, ranked: Scored[]): string {
  const out = [`EVOLVE ${cycle}: ${ranked.length} variants, best first`, ""];
  for (const s of ranked) out.push(`  ${String(s.score).padStart(5)}  ${s.id.padEnd(4)} ${(s.genes.join(" + ") || "baseline").padEnd(44)} ${s.why.join(", ")} · ${s.minutes} min`);
  const best = ranked[0];
  if (best?.score) out.push("", `  best: ${best.id} in lane ${best.lane} (${best.path})`, `  promote its genes: [work] genes = ${JSON.stringify(best.genes)} in .haystack; or hs evolve ${cycle.split("-c")[0]} again to mutate it`);
  return out.join("\n");
}
