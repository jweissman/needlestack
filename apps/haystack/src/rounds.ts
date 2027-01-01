// A long check runs in rounds (NS-1170), what failed last and what is cheapest first: after each it says what it has, and what ran is kept, so that one
// that is stopped has an answer, and asked again goes on from there.

import { fitting } from "./check.ts";
import type { Ran, RunOptions } from "./proofs.ts";

/** What a round takes, in seconds: the first soon says something, and a later one loses no more than this when it is stopped. */
const ROUNDS = [15, 30, 60];

export interface Rounds {
  /** What ran to its end, and what did not run or was cut off. */
  done: string[];
  left: string[];
  ran?: Pick<Ran, "failed" | "ms" | "said">;
  stopped?: true;
}

/** One of which no time is kept is taken for one like the others: as the dearest it would have a round nearly to itself. */
const UNTIMED = 2000;

/** The specs of one round; at least one, however dear. Pure. */
export function round(left: readonly string[], ms: ReadonlyMap<string, number>, failed: ReadonlySet<string>, k: number, workers: number): string[] {
  const known = left.flatMap((s) => ms.get(s) ?? []).sort((a, b) => a - b);
  const usual = known[known.length >> 1] ?? UNTIMED;
  const { run } = fitting(left, new Map(left.map((s) => [s, ms.get(s) ?? usual])), failed, ROUNDS[Math.min(k, ROUNDS.length - 1)]!, workers);
  return run.length ? run : [...left].sort((a, b) => (ms.get(a) ?? Infinity) - (ms.get(b) ?? Infinity) || a.localeCompare(b)).slice(0, workers);
}

/** Runs these specs, in rounds where that is `long`. SIGINT and SIGTERM end the round under way, and what the rounds before it found is returned. */
export async function inRounds(specs: string[], go: (some: string[], o: RunOptions) => Promise<Ran>, o: { long: boolean; ms: ReadonlyMap<string, number>; failed: ReadonlySet<string>; workers: number; say: (line: string) => unknown }): Promise<Rounds> {
  const out: Rounds = { done: [], left: [...specs] };
  const stop = new AbortController();
  const stopped = () => stop.abort();
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, stopped);
  try {
    for (let k = 0; out.left.length && !stop.signal.aborted; k++) {
      const some = o.long ? round(out.left, o.ms, o.failed, k, o.workers) : out.left;
      const ran = await go(some, { signal: stop.signal, round: k > 0 }).catch((e) => {
        if (!stop.signal.aborted) throw e;
      });
      if (!ran) break;
      const now = new Set(some);
      out.done.push(...some);
      out.left = out.left.filter((s) => !now.has(s));
      out.ran = { failed: [...(out.ran?.failed ?? []), ...ran.failed].sort(), ms: (out.ran?.ms ?? 0) + ran.ms, said: [...(out.ran?.said ?? []), ...ran.said] };
      const bad = out.ran.failed;
      if (out.left.length) o.say(`  › ${out.done.length} of ${specs.length} specs, ${Math.round(out.ran.ms / 1000)} s · ${bad.length ? `${bad.length} failed: ${bad.slice(0, 3).join(", ")}${bad.length > 3 ? ", …" : ""}` : "none failed"}`);
    }
  } finally {
    for (const s of ["SIGINT", "SIGTERM"] as const) process.off(s, stopped);
  }
  if (out.left.length) out.stopped = true;
  return out;
}

/** More than this many that failed are a broken change or a broken machine, and not a busy one. */
const FEW = 6;

/**
 * Those of the specs that failed which pass by themselves, where the machine had more to do than it has cores (NS-1171): a test about time fails so for nothing
 * the change did, and its red would stand until somebody ran it again. Nothing is asked on a quiet machine, nor where it would take over `most` ms.
 */
export async function passAlone(failed: readonly string[], ms: ReadonlyMap<string, number>, load: number, go: (some: string[], o: RunOptions) => Promise<Ran>, most = 30_000): Promise<string[]> {
  if (load <= 1 || !failed.length || failed.length > FEW || failed.reduce((n, s) => n + (ms.get(s) ?? UNTIMED), 0) > most) return [];
  const again = new Set((await go([...failed], { workers: 1, round: true })).failed);
  return failed.filter((s) => !again.has(s));
}
