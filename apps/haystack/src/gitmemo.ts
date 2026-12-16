// What git answers about a repository that cannot change while one hs process runs, asked once (NS-521).
//
// The git directory and the common directory are found by reading `.git` (a directory, or in a linked worktree a
// `gitdir:` pointer file and its `commondir`): no process, and the same answer `git rev-parse` gives. Only when `.git`
// is not at the root (hs run in a subdirectory) does git itself answer, once.
//
// Answers that do move (HEAD, the status) are remembered only inside `memoScope`, which a read-only report such as
// `hs stats` opens around its one look at the repository; a long-running process never sees a stale HEAD.

import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const dirs = new Map<string, { git: string; common: string }>();

function fromFiles(root: string): { git: string; common: string } | undefined {
  const dot = join(root, ".git");
  try {
    if (statSync(dot).isDirectory()) return { git: dot, common: dot };
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, "utf8"));
    if (!m) return undefined;
    const git = resolve(root, m[1]!.trim());
    const pointer = join(git, "commondir");
    return { git, common: existsSync(pointer) ? resolve(git, readFileSync(pointer, "utf8").trim()) : git };
  } catch {
    return undefined;
  }
}

function dirsOf(root: string): { git: string; common: string } | undefined {
  const known = dirs.get(root);
  if (known) return known;
  let found = fromFiles(root);
  if (!found) {
    const ask = (flag: string) => {
      try {
        const r = Bun.spawnSync(["git", "rev-parse", flag], { cwd: root, stdout: "pipe", stderr: "ignore" });
        const d = r.exitCode === 0 ? r.stdout.toString().trim() : "";
        return d ? (isAbsolute(d) ? d : resolve(root, d)) : undefined;
      } catch {
        return undefined; // the directory is gone: spawning in it fails before git runs
      }
    };
    const git = ask("--git-dir");
    const common = ask("--git-common-dir");
    found = git && common ? { git, common } : undefined;
  }
  if (found) dirs.set(root, found);
  return found;
}

/** This checkout's own git directory (absolute); undefined outside a repository. */
export const gitDirOf = (root: string): string | undefined => dirsOf(root)?.git;

/** The shared git directory, the same from the main checkout and every worktree (absolute); undefined outside a repository. */
export const commonDirOf = (root: string): string | undefined => dirsOf(root)?.common;

let scope: Map<string, unknown> | undefined;

/** Runs `f` with git answers that move (HEAD, status) remembered, so one report asks each once. */
export async function memoScope<T>(f: () => Promise<T>): Promise<T> {
  const outer = scope;
  scope ??= new Map();
  try {
    return await f();
  } finally {
    scope = outer;
  }
}

/** How many times each kind of read really happened in this process: a report's reads are counted so they cannot creep back (NS-609). */
export const reads: Record<string, number> = {};
export const counted = (what: string): void => void (reads[what] = (reads[what] ?? 0) + 1);

let depsOpen: Set<string> | undefined;

/** Runs `f` and says which files it declared it read (dependOn): what a kept report must be checked against (NS-607). */
export async function collectDeps<T>(f: () => Promise<T>): Promise<{ value: T; deps: string[] }> {
  const outer = depsOpen;
  const mine = (depsOpen = new Set<string>());
  try {
    const value = await f();
    return { value, deps: [...mine].sort() };
  } finally {
    depsOpen = outer;
    for (const d of mine) outer?.add(d);
  }
}

/** Declares that the report being computed read this file (absolute path), existing or not. */
export function dependOn(path: string): void {
  depsOpen?.add(path);
}

/** `f()`, remembered under `key` for this root while a memoScope is open; otherwise just `f()`. */
export function memoized<T>(root: string, key: string, f: () => T): T {
  if (!scope) return f();
  const k = `${root}\0${key}`;
  if (!scope.has(k)) scope.set(k, f());
  return scope.get(k) as T;
}

/** `git status --porcelain=v1 -z --untracked-files=all`, raw; null when git cannot say. */
export function statusZ(root: string, fresh = false): string | null {
  const read = () => {
    counted("git status");
    const r = Bun.spawnSync(["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: root, stderr: "ignore" });
    return r.exitCode === 0 ? r.stdout.toString() : null;
  };
  return fresh ? read() : memoized(root, "statusZ", read);
}

/**
 * NS-596: every local branch with its tip and how far it is ahead of `trunk`, oldest tip first (refname breaks ties), in
 * one process; null when git cannot say. A report that wants lanes and unlanded branches asks once, not twice.
 */
export function branchRows(root: string, trunk: string): { name: string; sha: string; ahead: number }[] | null {
  return memoized(root, `branchRows\0${trunk}`, () => {
    const r = Bun.spawnSync(["git", "for-each-ref", "--sort=refname", "--sort=committerdate", `--format=%(refname:short)\t%(objectname)\t%(ahead-behind:${trunk})`, "refs/heads"], { cwd: root, stdout: "pipe", stderr: "ignore" });
    if (r.exitCode !== 0) return null;
    return r.stdout.toString().split("\n").filter(Boolean).map((l) => {
      const [name = "", sha = "", ab = ""] = l.split("\t");
      return { name, sha, ahead: Number(ab.split(" ")[0]) };
    });
  });
}

/**
 * NS-596: whether `ref` (refs/heads/main) exists, read from git's files (a loose ref, packed-refs) with no process;
 * undefined when the layout cannot say, and the caller asks git.
 */
export function refExistsFromFiles(root: string, ref: string): boolean | undefined {
  const dirs = dirsOf(root);
  if (!dirs) return undefined;
  try {
    for (const dir of [dirs.git, dirs.common]) if (isFile(join(dir, ref))) return true;
    const packed = join(dirs.common, "packed-refs");
    if (!existsSync(packed)) return false;
    return readFileSync(packed, "utf8").split("\n").some((line) => line.endsWith(` ${ref}`));
  } catch {
    return undefined;
  }
}

/** Whether a memoScope is open: a caller that can answer from what it has already asked may. */
export const inScope = (): boolean => scope !== undefined;

/** The changed paths of a -z status as lines ("XY path"), a rename's source folded into its destination. */
export function statusLines(z: string): string[] {
  const fields = z.split("\0").filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    out.push(fields[i]!);
    if (/^[RC]/.test(fields[i]!)) i++;
  }
  return out;
}

/**
 * HEAD's full sha read from the files git keeps (HEAD, a loose ref, packed-refs), with no process; undefined when it
 * cannot be read that way (a detached or unusual layout falls back to asking git). NS-550: a git spawn is ~25 ms, more
 * than the rest of a read's freshness check on a large tree.
 */
export function headShaFromFiles(root: string): string | undefined {
  const dirs = dirsOf(root);
  if (!dirs) return undefined;
  try {
    const head = readFileSync(join(dirs.git, "HEAD"), "utf8").trim();
    if (/^[0-9a-f]{40,64}$/.test(head)) return head;
    const ref = /^ref: (.+)$/.exec(head)?.[1];
    if (!ref) return undefined;
    for (const dir of [dirs.git, dirs.common]) {
      const loose = join(dir, ref);
      if (existsSync(loose)) return readFileSync(loose, "utf8").trim();
    }
    const packed = join(dirs.common, "packed-refs");
    if (!existsSync(packed)) return undefined;
    for (const line of readFileSync(packed, "utf8").split("\n")) if (line.endsWith(` ${ref}`)) return line.slice(0, line.indexOf(" "));
  } catch {
    return undefined;
  }
  return undefined;
}
