// What hs knows of a test that failed (NS-942): the plan `behind` in words, the same under hs verify, hs check and a landing. As every view, it is given
// `ask` and nothing else (views/nightly.ts). A commit that touched the spec is said as that, never as the cause.

import type { AskPlan, Row } from "../plans.ts";

/** A failed test, as a verdict carries it (evidence.ts FailedTest). */
export interface Asked { spec: string; test: string; revision?: string; /** The branch it failed on, where that is known. */ branch?: string }
export interface Touched { sha: string; at: string; subject: string }
/** The same work on another branch, as shared-work.ts finds it. */
export interface Shared {
  /** The branch whose red run holds the most of the same unlanded commits. */
  branch: string;
  run: number;
  at: string;
  /** How many of this revision's commits that are not on the trunk it holds, and how many there are. */
  commits: number;
  of: number;
  /** A later run that holds all of those and passes, with the commits it has and this revision lacks. */
  passes?: { branch: string; run: number; at: string; more: { sha: string; subject: string }[] };
}
export interface Behind { spec: string; test: string; claims: { claim: string; capability: string; items: string[] }[]; commits: Touched[]; before: { times: number; last?: string; where?: string; /** The branches CI saw it fail on, the newest first. */ branches?: string[] }; /** Another branch that is red on it with the same unlanded commits (shared-work.ts). */ shared?: Shared }

/** More failed tests than this are a broken batch: the first few say enough. */
const SHOWN = 3;

/**
 * `before`: when the command that met the failures began; its own runs are not an earlier failure. `touched`: the last commits of a spec as of the revision it
 * failed at, which git says: the history tables hold the trunk's, and a lane's own commit is the one most worth seeing.
 * `shared`: the same of the commits two branches have in common.
 */
export async function behind(ask: AskPlan, failed: readonly Asked[], before: string, touched: (f: Asked) => Touched[], shared?: (of: { revision: string; branch?: string }, runs: readonly Row<"test-runs">[]) => Shared | undefined): Promise<Behind[] | undefined> {
  const each = [...new Map(failed.map((f) => [`${f.spec}\0${f.test}`, f])).values()];
  if (!each.length) return [];
  const got = await ask("behind", { tests: JSON.stringify(each.map(({ spec, test }) => ({ spec, test }))), before });
  if (!got) return undefined;
  const of = (f: Asked, part: Row<"behind-failures">["part"]) => got.known.rows.filter((r) => r.spec === f.spec && r.test === f.test && r.part === part);
  return each.map((f) => {
    const [was] = of(f, "before");
    const same = f.revision && shared?.({ revision: f.revision, branch: f.branch }, got.runs.rows.filter((r) => r.spec === f.spec && r.test === f.test));
    return {
      spec: f.spec,
      test: f.test,
      claims: of(f, "claim").map((r) => ({ claim: r.says, capability: r.about, items: r.items.split(" ").filter(Boolean) })),
      commits: touched(f),
      before: was ? { times: was.times, last: was.at, where: was.says, ...(was.branches ? { branches: was.branches.split(" ") } : {}) } : { times: 0 },
      ...(same ? { shared: same } : {}),
    };
  });
}

/** Where else it is red: whoever has it open there may know why. Whose fault it is, this does not say. */
const on = (branches: string[] = []) => (branches.length ? `; on ${branches.slice(0, 3).join(", ")}${branches.length > 3 ? ` and ${branches.length - 3} more branch${branches.length === 4 ? "" : "es"}` : ""}` : "");

/** A commit's subject may be a paragraph. */
const short = (s: string) => (s.length > 100 ? `${s.slice(0, 99)}…` : s);

/** Whose work it came with, and where it is mended already: said before anyone looks for it a second time. */
function sharedLines({ branch, run, commits, of, passes }: Shared): string[] {
  const n = passes?.more.length ?? 0;
  return [
    `  shared   red on ${branch} too (run ${run}), which has ${commits} of the ${of} commit${of === 1 ? "" : "s"} here that the trunk lacks`,
    ...(passes ? [
      `  passes   on ${passes.branch} (run ${passes.run}), which has the same ${commits === 1 ? "one" : commits} and ${n ? `${n} commit${n === 1 ? "" : "s"} not here:` : "none that is not here: look at what only this branch has, or run it again"}`,
      ...passes.more.slice(0, SHOWN).map((c) => `           ${c.sha} ${short(c.subject)}`),
      ...(n > SHOWN ? [`           and ${n - SHOWN} more`] : []),
    ] : []),
  ];
}

/** Of several failures, how many are another branch's too: with a broken batch this is the one thing to know. */
function sharedSum(known: readonly Behind[]): string[] {
  const shared = known.flatMap((k) => k.shared ?? []);
  if (known.length < 2 || !shared.length) return [];
  const count = (names: string[]) => [...Map.groupBy(names, (n) => n)].map(([name, all]) => ({ name, n: all.length })).sort((a, b) => b.n - a.n).map(({ name, n }) => `${name} (${n})`).join(", ");
  const mended = shared.flatMap((s) => s.passes?.branch ?? []);
  return [
    `${shared.length} of these ${known.length} ${shared.length === 1 ? "is" : "are"} red elsewhere too, on branches with commits in common: ${count(shared.map((s) => s.branch))}`,
    ...(mended.length ? [`${mended.length} of them ${mended.length === 1 ? "passes" : "pass"} somewhere since: ${count(mended)}`] : []),
  ];
}

/** `claimed`: the page has said already which claim each proves, so here it is not said again (NS-1134). */
export function behindLines(all: readonly Behind[], claimed = false): string[] {
  // Those that are this branch's alone come first: nobody else is looking at them.
  const known = [...all.filter((k) => !k.shared), ...all.filter((k) => k.shared)];
  const more = known.length - SHOWN;
  return [
    ...known.slice(0, SHOWN).flatMap((k) => [
      `${k.spec} › ${k.test}`,
      ...(claimed && k.claims.length ? [] : k.claims.length ? k.claims.map((c) => `  proves   ${c.claim}  (${[c.capability, ...c.items].join(" · ")})`) : ["  proves   nothing the feature map claims"]),
      ...k.commits.map((c, i) => `  ${i ? "       " : "touched"}  ${c.sha} ${c.at.slice(0, 10)} ${short(c.subject)}`),
      `  before   ${k.before.times ? `failed ${k.before.times === 1 ? "once" : `${k.before.times} times`}, last on ${k.before.last!.slice(0, 10)} ${k.before.where}${on(k.before.branches)}` : "no earlier failure of it is on record"}`,
      ...(k.shared ? sharedLines(k.shared) : []),
    ]),
    ...(more > 0 ? [`and ${more} more failed test${more === 1 ? "" : "s"}`] : []),
    ...sharedSum(known),
  ];
}
