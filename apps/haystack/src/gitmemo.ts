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

/** `f()`, remembered under `key` for this root while a memoScope is open; otherwise just `f()`. */
export function memoized<T>(root: string, key: string, f: () => T): T {
  if (!scope) return f();
  const k = `${root}\0${key}`;
  if (!scope.has(k)) scope.set(k, f());
  return scope.get(k) as T;
}

/** `git status --porcelain=v1 -z --untracked-files=all`, raw; null when git cannot say. */
export function statusZ(root: string): string | null {
  return memoized(root, "statusZ", () => {
    const r = Bun.spawnSync(["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: root, stderr: "ignore" });
    return r.exitCode === 0 ? r.stdout.toString() : null;
  });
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
