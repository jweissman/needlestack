// hs proofs due (NS-668, NS-966): the specs a change can reach, before any other. Until the lookups have been right often enough here, the rest run after
// them, so nothing is left out and each such run is one that earns it; from then on the rest are not run. A red among the first ends it: that is the answer.

import { lookup, notEarned, run, tryLeftOut, type RunOptions } from "./proofs.ts";

export interface Due {
  /** Those that were due, and those looked up as proved. */
  due: string[];
  proved: string[];
  /** Why the proved ones are run all the same; undefined once that is earned. */
  earning?: string;
  /** How many of the proved ones ran after the others. */
  rest: number;
  failed: string[];
  wrong: string[];
  ms: number;
  output: string;
}

type Part = Pick<Due, "failed" | "wrong" | "ms" | "output">;
const NONE: Part = { failed: [], wrong: [], ms: 0, output: "" };

/** One group of specs. A shared run adds to a record and cannot make one: a spec without one runs isolated. */
async function part(root: string, specs: string[], revision: string, o: RunOptions): Promise<Part> {
  if (!specs.length) return NONE;
  if (!o.shared) return run(root, specs, revision, o);
  const none = new Set((await lookup(root, specs)).specs.filter((k) => !k.last).map((k) => k.spec));
  const alone = none.size ? await run(root, [...none], revision, { ...o, shared: false }) : NONE;
  const rest = specs.filter((s) => !none.has(s));
  return both(alone, rest.length ? await run(root, rest, revision, o) : NONE);
}

const both = (a: Part, b: Part): Part => ({ failed: [...a.failed, ...b.failed].sort(), wrong: [...a.wrong, ...b.wrong].sort(), ms: a.ms + b.ms, output: [a.output, b.output].filter(Boolean).join("\n") });

export interface DueOptions extends Omit<RunOptions, "slot" | "within"> {
  /** Told how the due ones ended before the rest begin. */
  say?: (so: Due) => unknown;
  /** Runs so many specs when the machine has room for them: asked for each group, so that a few due ones wait for nobody's suite. */
  inSlot?: <T>(n: number, go: (slot?: string) => Promise<T>) => Promise<T>;
}

export async function due(root: string, specs: string[], revision: string, o: DueOptions = {}): Promise<Due> {
  const { say, inSlot = (_, go) => go(), ...how } = o;
  const proved = (await lookup(root, specs)).specs.filter((k) => k.state === "proved").map((k) => k.spec);
  const held = new Set(proved);
  const reached = specs.filter((s) => !held.has(s));
  const first = await inSlot(reached.length, (slot) => part(root, reached, revision, { ...how, slot }));
  const so: Due = { due: reached, proved, earning: notEarned(root), rest: 0, ...first };
  if (!so.earning || !proved.length || first.failed.length) return so;
  await say?.(so);
  // Where nothing was due the lookup said only that nothing had changed: being right about that earns nothing.
  return { ...so, rest: proved.length, ...both(first, await inSlot(proved.length, (slot) => tryLeftOut(root, proved, revision, { ...how, slot, idle: !reached.length }))) };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const many = (n: number) => `${n} spec${n === 1 ? "" : "s"}`;

/** How a group of specs ended: the errors first, then the count and the names. */
export const ranLines = (n: number, r: Pick<Part, "failed" | "ms" | "output">): string[] => [
  ...(r.failed.length ? r.output.trimEnd().split("\n").filter((l) => /\(fail\)|error:/i.test(l)).slice(0, 40) : []),
  `${many(n)} run in ${seconds(r.ms)}: ${n - r.failed.length} passed, ${r.failed.length} failed`,
  ...r.failed.map((f) => `  ${f}`),
];

/** Told after the due ones, and again at the end where the rest ran too. */
export function dueLines(so: Due): string[] {
  if (so.rest) return [...ranLines(so.due.length + so.rest, so), ...(so.wrong.length ? [`  the lookup was wrong about ${so.wrong.join(", ")}: nothing is left out here for 30 days`] : [`  the lookup was right about the ${so.rest} it would have left out`])];
  const of = `${so.proved.length} passed before, and nothing they read has changed`;
  const ran = so.due.length ? ranLines(so.due.length, so) : ["no spec is due"];
  if (!so.proved.length) return ran;
  if (!so.earning) return [...ran, `  ${of}: not run`];
  return [...ran, so.failed.length ? `  ${of}: not run yet` : `  ${of}: run now all the same, since ${so.earning}`];
}
