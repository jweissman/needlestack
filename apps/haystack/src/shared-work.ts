// Whether a red test is one that another branch has open already (NS-965). Two branches that carry the same unlanded commits fail for the same one: in 130 red
// runs of a large repository 321 failures were such repeats, and an earlier run contradicted it for 4. A commit is known by when it was written and its subject,
// which a rebase keeps, as it does not keep the sha. Git is asked only for what is here: a commit nobody fetched is counted, not fetched.

import { gitHere } from "./git.ts";
import type { Row } from "./plans.ts";

type Seen = Pick<Row<"test-runs">, "branch" | "sha" | "run" | "at" | "status">;
interface Commit { key: string; sha: string; subject: string }

/** Asks git once for each revision, however many tests failed there. */
export function sharedWork(root: string, trunk: string) {
  const kept = new Map<string, Commit[] | undefined>();
  const there = new Map<string, boolean>();
  const isHere = (rev: string) => there.get(rev) ?? (there.set(rev, !!gitHere(root, "rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`)), there.get(rev)!);
  const log = (rev: string, not: string): Commit[] | undefined => {
    const asked = `${rev} ${not}`;
    if (!kept.has(asked)) {
      kept.set(asked, isHere(rev) && isHere(not) ? gitHere(root, "log", "--format=%h%x09%at %s", rev, "--not", not, "--").split("\n").filter(Boolean).map((l) => {
        const [sha, key] = [l.slice(0, l.indexOf("\t")), l.slice(l.indexOf("\t") + 1)];
        return { sha, key, subject: key.slice(key.indexOf(" ") + 1) };
      }) : undefined);
    }
    return kept.get(asked);
  };
  return ({ revision, branch }: { revision: string; branch?: string }, runs: readonly Seen[]) => {
    const at = revision.replace(/\+.*$/, "");
    const own = log(at, trunk);
    if (!own?.length) return undefined;
    const mine = new Set(own.map((c) => c.key));
    // Its own earlier runs say nothing of another's, and a run of this very commit is its own by whatever name.
    const others = runs.filter((r) => r.sha !== at && r.branch !== branch);
    let best: { run: Seen; held: string[] } | undefined;
    for (const run of others.filter((r) => r.status === "failed")) {
      const held = (log(run.sha, trunk) ?? []).map((c) => c.key).filter((k) => mine.has(k));
      if (held.length > (best?.held.length ?? 0)) best = { run, held };
    }
    if (!best) return undefined;
    const { run, held } = best;
    const passes = others.filter((r) => r.status === "passed" && Date.parse(r.at) > Date.parse(run.at)).flatMap((r) => {
      const has = new Set(log(r.sha, trunk)?.map((c) => c.key));
      return held.every((k) => has.has(k)) ? [{ branch: r.branch, run: r.run, at: r.at, more: log(r.sha, at)!.filter((c) => !mine.has(c.key)).map(({ sha, subject }) => ({ sha, subject })) }] : [];
    }).sort((a, b) => a.more.length - b.more.length)[0]; // the fewest commits more say the most
    return { branch: run.branch, run: run.run, at: run.at, commits: held.length, of: mine.size, ...(passes ? { passes } : {}) };
  };
}
