// Which commit of a stack turned a test red (NS-1013). It is found by running: at the tip, at the base, then between them by halves. Which commit stands
// nearest by imports was measured first, and names the wrong one four times in five (docs/adopt/kyrie-inner-loop.md, NS-964).

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitOk, gitStrict as git } from "./git.ts";
import { endOf, specResults, type TestEnd } from "./test-ends.ts";
import { prepareWorktree, type WorktreeSetup } from "./worktree.ts";

/** How a test ended at a commit. absent: it, or its file, is not there yet. unknown: the run says nothing of it (the file did not load, or took too long). */
export type At = "failed" | "passed" | "absent" | "unknown";
export interface Turned { /** The first red one, counted from the oldest of the stack; `after` is how the test stood one commit earlier. */ commit: number; after: At }
/** `before`: it was red at the base too. `passes`: red on the first run at the tip, and not on the next. `wavers`: run again, the commit found or the one before it said something else. `between`: the last commit where it was not red and the first where it was, where none between them can be judged. */
export type Verdict = Turned | "before" | "passes" | "wavers" | "unknown" | { between: [number, number] };

/**
 * The commit that turned one test. `at` says how it ended at commit k, 0 to n - 1, and -1 is the base. A commit in `suspects` is asked first: failures share
 * their cause. What is named was seen red there and not red just before, whatever happens elsewhere in the stack.
 */
export async function turned(n: number, at: (k: number) => Promise<At>, suspects: readonly number[] = []): Promise<Verdict> {
  const tip = await at(n - 1);
  if (tip !== "failed") return tip === "unknown" ? "unknown" : "passes";
  let was = await at(-1);
  if (was === "failed") return "before";
  if (was === "unknown") return "unknown";
  let [lo, hi] = [-1, n - 1];
  const dark = new Set<number>();
  const ask = async (k: number) => {
    const said = await at(k);
    if (said === "unknown") dark.add(k);
    else if (said === "failed") hi = k;
    else [lo, was] = [k, said];
  };
  for (const s of suspects) for (const k of [s, s - 1]) if (k > lo && k < hi) await ask(k);
  while (hi - lo > 1) {
    const mid = (lo + hi) / 2;
    const next = Array.from({ length: hi - lo - 1 }, (_, i) => lo + 1 + i).filter((k) => !dark.has(k)).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
    if (next === undefined) return { between: [lo, hi] };
    await ask(next);
  }
  return { commit: hi, after: was };
}

export interface Commit { sha: string; subject: string }
export interface Failure { spec: string; /** Absent: the file fails as a whole, and names no test. */ test?: string; verdict: Verdict }
export interface Blame { base: string; commits: Commit[]; failures: Failure[]; passing: string[]; runs: number; ms: number }

/** The commits of a stack, oldest first. A lane that was merged in is one commit: the merge. */
export const stackOf = (root: string, base: string, tip: string): Commit[] =>
  git(root, "log", "--first-parent", "--reverse", "--format=%H%x09%s", `${base}..${tip}`).split("\n").filter(Boolean).map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) }));

interface Ended { ok: boolean; there: boolean; tests: Record<string, TestEnd>; late?: boolean }
const WHOLE = undefined;
/** How one test ended in a run of its file. Pure. */
export function endedAs(r: Ended, test: string | undefined): At {
  if (!r.there) return "absent";
  if (r.late) return "unknown";
  if (test === WHOLE) return r.ok ? "passed" : "failed";
  const said = endOf(r.tests, test);
  if (said) return said === "failed" ? "failed" : "passed";
  // A file that did not load names no test: that is not the test being absent.
  return r.ok || Object.values(r.tests).includes("failed") ? "absent" : "unknown";
}

/** What `bun test -t` is given to run these tests alone: a name there is its describes and its own, a space between. */
export const onlyThese = (tests: readonly string[]): string => `^ ?(${tests.map((t) => t.split(" > ").join(" ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`;

/** The test runs under way, which end with the command. */
const under = new Set<{ kill(signal: "SIGKILL"): void }>();

async function runSpec(wt: string, spec: string, out: string, ms: number, only?: string): Promise<Ended> {
  const none = { ok: false, there: true, tests: {} };
  if (!existsSync(join(wt, spec))) return { ...none, there: false };
  rmSync(out, { force: true });
  const p = Bun.spawn(["bun", "test", `./${spec}`, ...(only ? ["-t", only] : []), "--reporter=junit", `--reporter-outfile=${out}`], { cwd: wt, stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: ms, killSignal: "SIGKILL", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  under.add(p);
  const code = await p.exited;
  under.delete(p);
  if (p.signalCode) return { ...none, late: true };
  return { ok: code === 0, there: true, tests: existsSync(out) ? Object.assign({}, ...[...specResults(readFileSync(out, "utf8")).values()].map((f) => f.tests)) : {} };
}

export interface BlameOptions { workers: number; setup?: WorktreeSetup; section?: string; timeout?: number; say?: (line: string) => void }

/** A throwaway worktree that goes from commit to commit, made ready afresh at each. What was built at one is gone at the next; the dependencies stay. */
function walker(root: string, wt: string, o: BlameOptions): (sha: string) => void {
  const keep = ["node_modules", ...(o.setup?.link ?? [])].flatMap((l) => ["-e", l.replace(/\/+$/, "")]);
  let here = "";
  return (sha) => {
    if (here === sha) return;
    git(wt, "checkout", "-qf", "--detach", sha);
    git(wt, "clean", "-xfdq", ...keep);
    const ready = prepareWorktree(root, wt, o.setup, o.section);
    if (!ready.ok) throw new Error(`a throwaway worktree could not be made ready at ${sha.slice(0, 9)}: ${ready.problem?.join("; ")}`);
    here = sha;
  };
}

/** One spec: what fails in it at the tip, and the commit that turned each. `run` runs it at a commit of the stack, of the tests in `only` where given. */
async function askSpec(spec: string, n: number, suspects: number[], run: (k: number, only?: string) => Promise<Ended>): Promise<Failure[]> {
  const [ran, again] = [new Map<number, Ended>(), new Map<number, Ended>()];
  let only: string | undefined;
  const runAt = async (k: number, kept = ran) => {
    const r = kept.get(k) ?? (await run(k, only));
    kept.set(k, r);
    return r;
  };
  const tip = await runAt(n - 1);
  if (tip.ok) return [];
  const red = Object.entries(tip.tests).filter(([, e]) => e === "failed").map(([t]) => t);
  if (red.length) {
    // The rest of the file is most of its time. But a test may fail only after the others: then the file is run whole at every commit.
    only = onlyThese(red);
    const alone = await run(n - 1, only);
    if (!red.every((t) => endedAs(alone, t) === "failed")) only = undefined;
    ran.set(n - 1, only ? alone : await run(n - 1));
  }
  const names = red.length ? red : [WHOLE];
  // Red at the base clears the whole stack, so one run is not taken for it: a slow test on a busy machine runs out of time. The second look decides.
  const atBase = await runAt(-1);
  if (names.some((t) => endedAs(atBase, t) === "failed")) ran.set(-1, await runAt(-1, again));
  const out: Failure[] = [];
  for (const test of names) {
    let verdict = await turned(n, async (k) => endedAs(await runAt(k), test), suspects);
    // A test that comes and goes would name any commit: the pair that is named is run a second time.
    if (isTurned(verdict) && (endedAs(await runAt(verdict.commit, again), test) !== "failed" || endedAs(await runAt(verdict.commit - 1, again), test) !== verdict.after)) verdict = "wavers";
    if (isTurned(verdict) && !suspects.includes(verdict.commit)) suspects.unshift(verdict.commit);
    out.push({ spec, ...(test === WHOLE ? {} : { test }), verdict });
  }
  return out;
}

/** Works in throwaway worktrees, side by side, and leaves none of them behind. Nothing is recorded: the runs are of other commits than this one. */
async function inTrees(root: string, sha: string, n: number, o: BlameOptions, work: (wt: string, go: (sha: string) => void) => Promise<void>): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), "hs-blame-"));
  const trees = Array.from({ length: n }, (_, k) => join(temp, String(k)));
  const away = () => {
    for (const wt of trees) gitOk(root, "worktree", "remove", "--force", wt);
    rmSync(temp, { recursive: true, force: true });
    gitOk(root, "worktree", "prune");
  };
  // It takes minutes, so it is stopped by hand: the clone then keeps no worktree of it, and no test goes on.
  const stopped = () => {
    for (const p of under) p.kill("SIGKILL");
    away();
    process.exit(130);
  };
  for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, stopped);
  try {
    // One after another: git worktree add reads its siblings (NS-689).
    for (const wt of trees) git(root, "worktree", "add", "--detach", "-q", wt, sha);
    await Promise.all(trees.map((wt) => work(wt, walker(root, wt, o))));
  } finally {
    for (const s of ["SIGINT", "SIGTERM"] as const) process.off(s, stopped);
    away();
  }
}

/** Gives each of these to whichever worker is free. */
async function each<T>(left: T[], work: (one: T) => Promise<void>): Promise<void> {
  for (let one = left.shift(); one !== undefined; one = left.shift()) await work(one);
}

/** Runs the specs over the stack. */
export async function blame(root: string, base: string, commits: Commit[], specs: string[], o: BlameOptions): Promise<Blame> {
  const began = performance.now();
  const found: Blame = { base, commits, failures: [], passing: [], runs: 0, ms: 0 };
  const suspects: number[] = [];
  const left = [...specs];
  await inTrees(root, commits.at(-1)!.sha, Math.min(o.workers, specs.length), o, (wt, go) => each(left, async (spec) => {
    const failures = await askSpec(spec, commits.length, suspects, (k, only) => {
      go(k < 0 ? base : commits[k]!.sha);
      found.runs++;
      return runSpec(wt, spec, `${wt}.xml`, o.timeout ?? 120_000, only);
    });
    found.failures.push(...failures);
    if (!failures.length) found.passing.push(spec);
    o.say?.(`${specs.length - left.length} of ${specs.length} asked, ${found.runs} runs`);
  }));
  return { ...found, ms: Math.round(performance.now() - began) };
}

/**
 * How tests ended at the base, for as long as `ms` allows; a spec there was no time for is left out (NS-1169). `reds`: by spec, the tests that failed, or
 * nothing where the question is of the file. All run in one worktree, as a suite does: each costs ten seconds to make where there are 20,000 files, and that is
 * not counted. A red there clears the change, so one run is not taken for it: a test counts as red where it failed twice. The tests are run alone, which is
 * sooner; where one then passes, the whole file is run, since a test may fail only after the others.
 */
export async function endsAtBase(root: string, base: string, reds: ReadonlyMap<string, readonly string[]>, ms: number, o: BlameOptions): Promise<Map<string, (test: string | undefined) => At>> {
  const ends = new Map<string, (test: string | undefined) => At>();
  await inTrees(root, base, 1, o, async (wt, go) => {
    go(base);
    const until = Date.now() + ms;
    const ask = async ([k, [spec, tests]]: [number, readonly [string, readonly string[]]]) => {
      const run = async (only?: string) => (Date.now() < until ? runSpec(wt, spec, `${wt}-${k}.xml`, until - Date.now(), only) : undefined);
      const both = (r?: Ended): r is Ended => !!r && !r.late && tests.length > 0 && tests.every((t) => endedAs(r, t) === "failed");
      const alone = tests.length ? onlyThese(tests) : undefined;
      let first = alone ? await run(alone) : undefined;
      let again = both(first) ? await run(alone) : undefined;
      if (!both(again)) [first, again] = [await run(), undefined];
      if (!first || first.late) return;
      again ??= first.there && !first.ok ? await run() : first;
      if (!again || again.late) return;
      const [one, two] = [first, again];
      ends.set(spec, (test) => {
        const [a, b] = [endedAs(one, test), endedAs(two, test)];
        return a === b ? a : "unknown";
      });
    };
    const left = [...[...reds].entries()];
    await Promise.all(Array.from({ length: Math.min(o.workers, reds.size) }, () => each(left, ask)));
  });
  return ends;
}

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const isTurned = (v: Verdict): v is Turned => typeof v === "object" && "commit" in v;
const nameOf = (f: Failure) => (f.test === undefined ? `${f.spec} (the whole file)` : `${f.spec} › ${f.test}`);

/** The commits that turned something, the one that turned most first. */
export function culprits(b: Blame): { commit: Commit; failures: (Failure & { verdict: Turned })[] }[] {
  const by = new Map<number, (Failure & { verdict: Turned })[]>();
  for (const f of b.failures) if (isTurned(f.verdict)) by.set(f.verdict.commit, [...(by.get(f.verdict.commit) ?? []), { ...f, verdict: f.verdict }]);
  return [...by].sort(([a, x], [c, y]) => y.length - x.length || a - c).map(([k, failures]) => ({ commit: b.commits[k]!, failures }));
}

/** What was found, for a person. */
export function blameLines(b: Blame, most = 5): string[] {
  const some = (all: Failure[]) => [...all.slice(0, most).map((f) => `      ${nameOf(f)}${isTurned(f.verdict) && f.verdict.after === "absent" ? "  (new there, and red from its first run)" : ""}`), ...(all.length > most ? [`      … ${all.length - most} more: --json has all`] : [])];
  const part = (all: Failure[], says: string) => (all.length ? [`  ${many(all.length, "failure")} ${says}`, ...some(all)] : []);
  const sha = (k: number) => (k < 0 ? "the base" : b.commits[k]!.sha.slice(0, 9));
  const gaps = b.failures.filter((f) => typeof f.verdict === "object" && "between" in f.verdict);
  return [
    `BLAME  ${many(b.commits.length, "commit")}, ${b.base.slice(0, 9)}..${b.commits.at(-1)!.sha.slice(0, 9)} · ${b.failures.length ? many(b.failures.length, "failure") : "nothing fails at the tip here"}`,
    ...culprits(b).flatMap(({ commit, failures }) => [`  ✗ ${commit.sha.slice(0, 9)} ${commit.subject}`, `    turned ${many(failures.length, "test")} red`, ...some(failures)]),
    ...part(b.failures.filter((f) => f.verdict === "before"), "red before these commits too: not theirs"),
    ...gaps.flatMap((f) => { const [lo, hi] = (f.verdict as { between: [number, number] }).between; return [`  ? ${nameOf(f)}`, `      turned after ${sha(lo)} and by ${sha(hi)}: the file does not run at the commits between them`]; }),
    ...part(b.failures.filter((f) => f.verdict === "unknown"), "that cannot be told: the file does not run at the base, or takes too long"),
    ...part(b.failures.filter((f) => ["wavers", "passes"].includes(f.verdict as string)), "that came and went: two runs of one commit differed, so no commit is named"),
    ...(b.passing.length ? [`  ${many(b.passing.length, "file")} passed at the tip here: ${b.passing.slice(0, most).join(", ")}${b.passing.length > most ? ", …" : ""}`] : []),
    `  ${many(b.runs, "run")} of one file at one commit, in ${(b.ms / 1000).toFixed(0)} s`,
  ];
}

/** The same for a program. */
export const blameJson = (b: Blame) => ({
  schema: 1, base: b.base, tip: b.commits.at(-1)!.sha, commits: b.commits.length,
  failures: b.failures.map((f) => {
    const v = f.verdict;
    const says = isTurned(v) ? { verdict: "turned", commit: b.commits[v.commit]!.sha, subject: b.commits[v.commit]!.subject, new_test: v.after === "absent" }
      : typeof v === "object" ? { verdict: "between", after: v.between[0] < 0 ? b.base : b.commits[v.between[0]]!.sha, by: b.commits[v.between[1]]!.sha } : { verdict: v };
    return { spec: f.spec, test: f.test ?? null, ...says };
  }),
  passing: b.passing, runs: b.runs, ms: b.ms,
});
