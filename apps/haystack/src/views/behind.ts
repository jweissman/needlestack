// What hs knows of a test that failed (NS-942): the plan `behind` in words, the same under hs verify, hs check and a landing. As every view, it is given
// `ask` and nothing else (views/nightly.ts). A commit that touched the spec is said as that, never as the cause.

import type { AskPlan, Row } from "../plans.ts";

/** A failed test, as a verdict carries it (evidence.ts FailedTest). */
export interface Asked { spec: string; test: string; revision?: string }
export interface Touched { sha: string; at: string; subject: string }
export interface Behind { spec: string; test: string; claims: { claim: string; capability: string; items: string[] }[]; commits: Touched[]; before: { times: number; last?: string; where?: string; /** The branches CI saw it fail on, the newest first. */ branches?: string[] } }

/** More failed tests than this are a broken batch: the first few say enough. */
const SHOWN = 3;

/**
 * `before`: when the command that met the failures began; its own runs are not an earlier failure. `touched`: the last commits of a spec as of the revision it
 * failed at, which git says: the history tables hold the trunk's, and a lane's own commit is the one most worth seeing.
 */
export async function behind(ask: AskPlan, failed: readonly Asked[], before: string, touched: (f: Asked) => Touched[]): Promise<Behind[] | undefined> {
  const each = [...new Map(failed.map((f) => [`${f.spec}\0${f.test}`, f])).values()];
  if (!each.length) return [];
  const got = await ask("behind", { tests: JSON.stringify(each.map(({ spec, test }) => ({ spec, test }))), before });
  if (!got) return undefined;
  const of = (f: Asked, part: Row<"behind-failures">["part"]) => got.known.rows.filter((r) => r.spec === f.spec && r.test === f.test && r.part === part);
  return each.map((f) => {
    const [was] = of(f, "before");
    return {
      spec: f.spec,
      test: f.test,
      claims: of(f, "claim").map((r) => ({ claim: r.says, capability: r.about, items: r.items.split(" ").filter(Boolean) })),
      commits: touched(f),
      before: was ? { times: was.times, last: was.at, where: was.says, ...(was.branches ? { branches: was.branches.split(" ") } : {}) } : { times: 0 },
    };
  });
}

/** Where else it is red: whoever has it open there may know why. Whose fault it is, this does not say. */
const on = (branches: string[] = []) => (branches.length ? `; on ${branches.slice(0, 3).join(", ")}${branches.length > 3 ? ` and ${branches.length - 3} more branch${branches.length === 4 ? "" : "es"}` : ""}` : "");

/** A commit's subject may be a paragraph. */
const short = (s: string) => (s.length > 100 ? `${s.slice(0, 99)}…` : s);

export function behindLines(known: readonly Behind[]): string[] {
  const more = known.length - SHOWN;
  return [
    ...known.slice(0, SHOWN).flatMap((k) => [
      `${k.spec} › ${k.test}`,
      ...(k.claims.length ? k.claims.map((c) => `  proves   ${c.claim}  (${[c.capability, ...c.items].join(" · ")})`) : ["  proves   nothing the feature map claims"]),
      ...k.commits.map((c, i) => `  ${i ? "       " : "touched"}  ${c.sha} ${c.at.slice(0, 10)} ${short(c.subject)}`),
      `  before   ${k.before.times ? `failed ${k.before.times === 1 ? "once" : `${k.before.times} times`}, last on ${k.before.last!.slice(0, 10)} ${k.before.where}${on(k.before.branches)}` : "no earlier failure of it is on record"}`,
    ]),
    ...(more > 0 ? [`and ${more} more failed test${more === 1 ? "" : "s"}`] : []),
  ];
}
