// Which trunk a repository has, and where to measure from. It is a fact about git, so it sits below lanes: what reads the register's history
// asks it too (NS-754).

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { headShaFromFiles, indexJob, memoized, prefetch, refExistsFromFiles, refShaFromFiles, statusJob, statusZ } from "./gitmemo.ts";
import { gitOk as ok, gitRaw as tryGit } from "./git.ts";
import { haystackDir } from "./state.ts";

/** The trunk lanes branch from: the configured one, else main, else master where origin has no main either, else the current HEAD. */
export function trunkOf(root: string, trunk?: string): string {
  if (trunk) return trunk;
  const has = (ref: string) => refExistsFromFiles(root, ref) ?? !!tryGit(root, "rev-parse", "--verify", "--quiet", ref);
  if (has("refs/heads/main")) return "main";
  return has("refs/heads/master") && !has("refs/remotes/origin/main") ? "master" : "HEAD";
}

/** The branch a landing moves: the trunk by its name, and never "HEAD", which has no upstream to push to (NS-1125). HEAD only where no branch is checked out. */
export function landsOn(root: string, trunk?: string): string {
  const named = trunkOf(root, trunk);
  return named === "HEAD" ? tryGit(root, "symbolic-ref", "--short", "-q", "HEAD")?.trim() || named : named;
}

/** The job for `prefetch` that asks the trunk's sha and upstream; `trunkTip` finds it (NS-773). */
export const trunkRefJob = (name: string) => ({ [`trunkRef\0${name}`]: { args: ["for-each-ref", "--format=%(objectname)%09%(upstream:short)", `refs/heads/${name}`], parse: (o: string) => o } });

/**
 * Where to measure from: the trunk, or its upstream while the local branch is only behind it (NS-724). Kyrie moves its local main to a green
 * main alone, so a lane cut from origin/main seemed to have changed all that main had not yet taken in: 1,581 files. A trunk with commits of
 * its own is the trunk, and so is it for everything that moves it (hs land).
 */
export function trunkTip(root: string, trunk?: string): string {
  const named = trunkOf(root, trunk);
  return memoized(root, `trunkTip\0${named}`, () => {
    const has = (ref: string) => refExistsFromFiles(root, ref) ?? ok(root, "rev-parse", "--verify", "--quiet", ref);
    // No local main: origin's, or else a master, as main would be.
    if (named === "HEAD" && has("refs/remotes/origin/main")) return "origin/main";
    const name = named !== "HEAD" ? named : has("refs/heads/master") || has("refs/remotes/origin/master") ? "master" : undefined;
    if (!name) return "HEAD";
    const [key, job] = Object.entries(trunkRefJob(name))[0]!;
    const [here = "", upstream] = (memoized(root, key, () => tryGit(root, ...job.args)) ?? "").trim().split("\t");
    if (!here) return has(`refs/remotes/origin/${name}`) ? `origin/${name}` : name;
    const there = upstream && (refShaFromFiles(root, `refs/remotes/${upstream}`) ?? tryGit(root, "rev-parse", "--verify", "--quiet", `refs/remotes/${upstream}`)?.trim());
    if (!there || there === here) return name;
    // One commit is behind another for good, and asking took 80 ms in a clone with thousands of packs.
    const pair = `${here} ${there}`;
    if (!behind.has(pair)) behind.set(pair, isBehind(root, pair, () => ok(root, "merge-base", "--is-ancestor", here, there)));
    return behind.get(pair) ? upstream : name;
  });
}

/** The job for `prefetch` that asks where HEAD left REF; `leftAt` finds it. None where both are one commit by git's own files: nothing is asked then. */
export const leftJob = (root: string, ref: string) =>
  (same(root, ref) ? {} : { [`mergeBase\0${ref}`]: { args: ["merge-base", ref, "HEAD"], parse: (o: string) => o } });
/** The commit HEAD left REF at; undefined where they share none, or there is no REF. */
export const leftAt = (root: string, ref: string): string | undefined =>
  same(root, ref) ?? (memoized(root, `mergeBase\0${ref}`, () => tryGit(root, "merge-base", ref, "HEAD") ?? null)?.trim() || undefined);

/** HEAD's commit, where REF is a branch, here or a remote's, that is at it too. */
function same(root: string, ref: string): string | undefined {
  const head = headShaFromFiles(root);
  if (ref === "HEAD") return head;
  return head !== undefined && head === (refShaFromFiles(root, `refs/heads/${ref}`) ?? refShaFromFiles(root, `refs/remotes/${ref}`)) ? head : undefined;
}

/** The job for `prefetch` that asks what is committed since this branch left BASE; `treesSaid` finds it. Two trees are compared: no file is opened. */
export const treesJob = (base: string) => ({ [`trees\0${base}`]: { args: ["diff", "--name-status", "--no-renames", "-z", "--merge-base", base, "HEAD"], parse: (o: string) => o } });
/** Its answer; null where git has none, for want of BASE or of a commit both share. */
const treesSaid = (root: string, base: string): string | null => memoized(root, `trees\0${base}`, () => tryGit(root, ...treesJob(base)[`trees\0${base}`]!.args) ?? null);

/**
 * Files changed since this branch left BASE, committed or not, each with how: A new, D gone, M changed (NS-961). The trees say what is committed and the one
 * status a command asks for says the rest, so git walks the files once. A moved file is its old name gone and its new one added: what reads the old name is
 * as broken as if the file were deleted, whether the move is committed or not.
 */
export function changesSince(root: string, base: string): Map<string, string> {
  const how = new Map<string, string>();
  const words = base === "HEAD" || base === headShaFromFiles(root) ? [] : (treesSaid(root, base) ?? "").split("\0");
  for (let i = 0; i + 1 < words.length; i += 2) how.set(words[i + 1]!, words[i]!);
  const fields = (statusZ(root) ?? "").split("\0").filter(Boolean);
  for (let i = 0; i < fields.length; i++) {
    const [code, path] = [fields[i]!.slice(0, 2), fields[i]!.slice(3)];
    if (/[RC]/.test(code) && fields[++i] && code.includes("R")) how.set(fields[i]!, "D");
    if (!how.has(path) || code.includes("D")) how.set(path, code.includes("D") ? "D" : /[?ARC]/.test(code) ? "A" : "M");
  }
  return how;
}

/** What a report on a change asks git, asked at once (NS-814): how things stand, where the branch left REF, and what changed since. */
export async function askOfChange(root: string, ref: string): Promise<void> {
  const standing = prefetch(root, { ...statusJob, ...indexJob });
  await prefetch(root, leftJob(root, ref));
  const base = leftAt(root, ref); // where there is none, whoever asks for it says so
  await Promise.all([standing, base && base !== headShaFromFiles(root) ? prefetch(root, treesJob(base)) : undefined]);
}

/** The same of a change since the trunk, whose place is asked while git walks the files. Where that is, to measure from. */
export async function askOfTrunk(root: string, trunk?: string): Promise<string> {
  const standing = prefetch(root, { ...statusJob, ...indexJob });
  await prefetch(root, trunkRefJob(trunkOf(root, trunk)));
  const tip = trunkTip(root, trunk);
  await Promise.all([standing, askOfChange(root, tip)]);
  return tip;
}

/**
 * Why nothing here can say what changed since the trunk; undefined where git can. A shallow checkout of a pull request has no trunk in it, and compared with
 * HEAD all that was committed would be passed over: a check would be green about nothing. Someone on the only branch there is stands on the trunk.
 */
export function noBase(root: string, tip: string): string | undefined {
  if (headShaFromFiles(root) === undefined && !ok(root, "rev-parse", "--verify", "--quiet", "HEAD")) return undefined; // nothing is committed yet
  if (tip !== "HEAD") {
    if (leftAt(root, tip)) return undefined;
    if (!ok(root, "rev-parse", "--verify", "--quiet", `${tip}^{commit}`)) return `this clone has no ${tip} and no origin/${tip} to compare with: fetch it`;
    return `git finds no commit that ${tip} and this checkout share: fetch more of its history (actions/checkout: fetch-depth: 0)`;
  }
  const here = tryGit(root, "symbolic-ref", "--short", "-q", "HEAD")?.trim();
  const refs = () => tryGit(root, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes")?.trim().split("\n") ?? [];
  if (here && refs().length === 1 && tryGit(root, "rev-parse", "--is-shallow-repository")?.trim() === "false") return undefined;
  return 'this clone has no main or master, its own or origin\'s, to compare with: fetch the trunk (actions/checkout: fetch-depth: 0), or name it, trunk = "NAME" under [land] in .haystack';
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
