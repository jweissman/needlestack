// Whatever step hs advises, hs takes (NS-808). Every reading command runs over a repository with work going on in it, one that keeps its own register
// and pins and one that lets hs keep them; each hs command its answers name is then followed. A step that writes or asks GitHub is not taken.

import { expect, test } from "bun:test";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import { typedAs } from "../apps/haystack/src/commands/registry.ts";
import { fixture, type Fixture, type Result } from "./harness.ts";

const SKIPPED = new Set(["guru", "tutor", "recon", "ideas", "serve", "mcp"]);
/** Steps that change files or trunk, or ask GitHub or a model; running a check in a throwaway repository does no harm. */
const ACTS = /--(apply|refresh|update|accept-config|edit|watch)\b|\b(refresh|push|cycle|enqueue|resume|retire)\b|^(land|shadow|adopt|init|update|release)\b|^doctor "/;
/** A word to be filled in, or a part left out. */
const OPEN = /\b[A-Z]{2,}\b(?!-?\d)(?!-\d)|…|\.\.\.|[<>[\]|]/;

/** The hs commands a text names as steps: in backticks, or after a gap, an arrow, a dot, a colon or a bracket. What is no command of hs is prose. */
export function stepsIn(text: string): string[] {
  const said = [...text.matchAll(/`hs ([^`]+)`|(?:^| {2}|[→·:(] )\(?hs ([a-z][^`→·;,()|\n]*)/gm)].map((m) => m[1] ?? m[2]!.split(/ {2,}|: | — /)[0]!);
  const told = said.map((s) => s.trim().replace(/(\.? What| (opens?|lists?|gives?|shows?|finds?|runs?|sets?|plans?) (a|one|every|its|as)) .*$|[.:]$| (opens?|lists?|gives?|shows?|sets?|plans?) one$/, ""));
  return [...new Set(told)].filter((s) => COMMANDS.find(s.split(" ")[0]!));
}

const words = (step: string): string[] => [...step.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
async function each<T, R>(all: T[], work: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (k < all.length) { const i = k++; out[i] = await work(all[i]!); } }));
  return out;
}

async function refusedOn(f: Fixture, more: string[]): Promise<{ refused: string[]; followed: number }> {
  const reads = COMMANDS.all.filter((c) => ["show", "check", "plan"].includes(c.mode) && !SKIPPED.has(c.name) && !ACTS.test(c.name)).map((c) => typedAs(c));
  const asked = await each([...reads, ...more], async (step) => [step, await f.hs(...words(step))] as [string, Result]);
  const from = new Map<string, string>();
  for (const [step, r] of asked) for (const s of stepsIn(`${r.stdout}\n${r.stderr}`)) if (s !== step && !from.has(s)) from.set(s, step);
  const steps = [...from.keys()].filter((s) => !ACTS.test(s) && !OPEN.test(s));
  const ends = await each(steps, (s) => f.hs(...words(s.split(" | ")[0]!)));
  return { refused: steps.flatMap((s, i) => (ends[i]!.code === 2 ? [`hs ${from.get(s)} says: hs ${s} → ${ends[i]!.stderr.trim().split("\n").at(-1)}`] : [])), followed: steps.length };
}

for (const [example, more] of [
  ["provided", ["verify", "register show LA-1", "register history LA-1", "pins LA-1", "readiness lamps", "readiness urgent", "context LA-1", "context src/lamp.ts", "stats all", "doctor all", "mission path", "ci --base HEAD"]],
  ["widget-repo", ["verify", "stats all", "doctor all", "readiness urgent", "ci --base HEAD"]],
] as const)
  test(`every step hs advises on ${example} is one it takes (NS-808)`, async () => {
    const f = fixture({ NO_COLOR: "1", HAYSTACK_CI_BASE: "HEAD" }, example);
    try {
      await f.hs("verify");
      await f.write(example === "provided" ? "src/lamp.ts" : "src/new.ts", "export const lamp = (draught: boolean) => ({ lit: !draught });\n");
      const { refused, followed } = await refusedOn(f, [...more]);
      expect(refused).toEqual([]);
      expect(followed).toBeGreaterThan(12);
    } finally {
      f.cleanup();
    }
  }, 120_000);
