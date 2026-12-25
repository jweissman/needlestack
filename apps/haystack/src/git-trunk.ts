// Which trunk a repository has, and where to measure from. It is a fact about git, so it sits below lanes: what reads the register's history
// asks it too (NS-754).

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { headShaFromFiles, memoized, refExistsFromFiles, refShaFromFiles } from "./gitmemo.ts";
import { gitOk as ok, gitRaw as tryGit } from "./git.ts";
import { haystackDir } from "./state.ts";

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
    if (!behind.has(pair)) behind.set(pair, isBehind(root, pair, () => ok(root, "merge-base", "--is-ancestor", here, there)));
    return behind.get(pair) ? upstream : name;
  });
}
/**
 * Why nothing here can say what changed since the trunk; undefined where git can. A shallow checkout of a pull request has no trunk in it, and compared with
 * HEAD all that was committed would be passed over: a check would be green about nothing. Someone on the only branch there is, or on a `master`, stands on the trunk.
 */
export function noBase(root: string, tip: string): string | undefined {
  if (headShaFromFiles(root) === undefined && !ok(root, "rev-parse", "--verify", "--quiet", "HEAD")) return undefined; // nothing is committed yet
  if (tip !== "HEAD") return memoized(root, `mergeBase\0${tip}`, () => tryGit(root, "merge-base", tip, "HEAD") ?? null) ? undefined : `git finds no commit that ${tip} and this checkout share: fetch more of its history (actions/checkout: fetch-depth: 0)`;
  const here = tryGit(root, "symbolic-ref", "--short", "-q", "HEAD")?.trim();
  const refs = () => tryGit(root, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes")?.trim().split("\n") ?? [];
  if (here === "master" || (here && refs().length === 1 && tryGit(root, "rev-parse", "--is-shallow-repository")?.trim() === "false")) return undefined;
  return "this clone has no main and no origin/main to compare with: fetch the trunk (actions/checkout: fetch-depth: 0), or name it, trunk = \"NAME\" under [land] in .haystack";
}

const behind = new Map<string, boolean>();

/** A yes is kept for the next command too (NS-787). A no is not: a shallow clone says it of commits it has yet to fetch. */
function isBehind(root: string, pair: string, ask: () => boolean): boolean {
  const dir = haystackDir(root);
  const file = dir && join(dir, "behind.txt");
  let kept: string[] = [];
  try {
    kept = file ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  } catch {}
  if (kept.includes(pair)) return true;
  if (!ask()) return false;
  try {
    // Written whole beside it and renamed, so a reader sees one state or the other; the last few are enough.
    if (file) mkdirSync(dir, { recursive: true }), writeFileSync(`${file}.${process.pid}.tmp`, `${[...kept.slice(-19), pair].join("\n")}\n`), renameSync(`${file}.${process.pid}.tmp`, file);
  } catch {}
  return true;
}
