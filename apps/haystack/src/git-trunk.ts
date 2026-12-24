// Which trunk a repository has, and where to measure from. It is a fact about git, so it sits below lanes: what reads the register's history
// asks it too (NS-754).

import { memoized, refExistsFromFiles, refShaFromFiles } from "./gitmemo.ts";
import { gitOk as ok, gitRaw as tryGit } from "./git.ts";

/** The trunk lanes branch from: the configured one, else main, else the current HEAD. */
export function trunkOf(root: string, trunk?: string): string {
  if (trunk) return trunk;
  const known = refExistsFromFiles(root, "refs/heads/main");
  return (known ?? !!tryGit(root, "rev-parse", "--verify", "--quiet", "refs/heads/main")) ? "main" : "HEAD";
}

/** The job for `prefetch` that asks the trunk's sha and upstream; `trunkTip` finds it (NS-773). */
export const trunkRefJob = (name: string) => ({ [`trunkRef\0${name}`]: { args: ["for-each-ref", "--format=%(objectname)%09%(upstream:short)", `refs/heads/${name}`], parse: (o: string) => o } });

/**
 * Where to measure from: the trunk, or its upstream while the local branch is only behind it (NS-724). Kyrie moves its local main to a green
 * main alone, so a lane cut from origin/main seemed to have changed all that main had not yet taken in: 1,581 files. A trunk with commits of
 * its own is the trunk, and so is it for everything that moves it (hs land).
 */
export function trunkTip(root: string, trunk?: string): string {
  const name = trunkOf(root, trunk);
  return memoized(root, `trunkTip\0${name}`, () => {
    if (name === "HEAD") return tryGit(root, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/main") ? "origin/main" : name;
    const [key, job] = Object.entries(trunkRefJob(name))[0]!;
    const [here = "", upstream] = (memoized(root, key, () => tryGit(root, ...job.args)) ?? "").trim().split("\t");
    const there = upstream && (refShaFromFiles(root, `refs/remotes/${upstream}`) ?? tryGit(root, "rev-parse", "--verify", "--quiet", `refs/remotes/${upstream}`)?.trim());
    if (!there || there === here) return name;
    // One commit is behind another for good, and asking took 80 ms in a clone with thousands of packs.
    const pair = `${here} ${there}`;
    if (!behind.has(pair)) behind.set(pair, ok(root, "merge-base", "--is-ancestor", here, there));
    return behind.get(pair) ? upstream : name;
  });
}
const behind = new Map<string, boolean>();
