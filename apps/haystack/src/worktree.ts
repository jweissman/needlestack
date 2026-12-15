// NS-429: the identity of the worktree's inputs, so a view can say whether a receipt still speaks for what is on disk.
//
// A receipt is evidence for a revision. Edit a tracked file (the register, say) after a passing verify and the
// receipt says nothing about the edited tree. The digest is "clean" when git sees no change; otherwise it is a hash of
// each changed or untracked-not-ignored path and its content. It reads `git status` and hashes only the paths git
// reports, never the whole tree, so a clean tree costs one process.

import { memoized, statusZ } from "./gitmemo.ts";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";

/** Beyond this many changed paths, the digest hashes names and sizes only: still different when anything moves, and bounded. */
const CONTENT_LIMIT = 500;

/** "clean", "none" when this is not a git repository, or "dirty:<sha256>" of the changed paths and their contents. */
export function worktreeDigest(root: string): string {
  return memoized(root, "digest", () => digestNow(root));
}

/** Dirty proof reuse requires content, including a fresh status read around a test run. */
export function dirtyProofInputs(root: string, revision: string): string | undefined {
  if (!revision.endsWith("+dirty")) return;
  const digest = digestNow(root, true);
  return digest.startsWith("dirty:") ? digest : undefined;
}

function digestNow(root: string, proof = false): string {
  const out = statusZ(root, proof);
  if (out === null) return "none";
  if (!out) return "clean";
  const entries = out.split("\0").filter(Boolean);
  if (proof && entries.length > CONTENT_LIMIT) return "none";
  const h = createHash("sha256");
  let hashed = 0;
  for (const e of entries) {
    h.update(`${e}\0`);
    // A rename lists its source as a separate field; only the destination exists on disk, and a missing path hashes as absent.
    const path = e.slice(3);
    try {
      const st = proof ? lstatSync(join(root, path)) : statSync(join(root, path));
      if (proof && !st.isFile()) return "none";
      if (!st.isFile()) h.update(`dir:${st.size}\0`);
      else if (hashed++ < CONTENT_LIMIT) {
        const bytes = readFileSync(join(root, path));
        if (proof) h.update(createHash("sha256").update(bytes).digest());
        else h.update(bytes);
      }
      else h.update(`size:${st.size}:${st.mtimeMs}\0`);
    } catch (error) {
      if (proof && (error as NodeJS.ErrnoException).code !== "ENOENT") return "none";
      h.update("absent\0");
    }
  }
  return `dirty:${h.digest("hex").slice(0, 16)}`;
}

/**
 * Does a receipt taken with `then` (a worktreeDigest, or undefined for a receipt that kept none) still speak for the
 * worktree as `now` reads it? Undefined when the receipt kept no digest and the revision alone cannot tell.
 */
export function inputsChanged(then: string | undefined, now: string): boolean {
  if (then === undefined || then === "none" || now === "none") return false;
  return then !== now;
}

/** The same question for a receipt of either age: one without a digest is stale only when it was taken clean and the tree is dirty now. */
export function receiptStale(entry: { inputs?: string; revision: string }, now: string): boolean {
  if (entry.inputs !== undefined) return inputsChanged(entry.inputs, now);
  return !entry.revision.endsWith("+dirty") && now.startsWith("dirty:");
}

/** NS-476: what a throwaway worktree needs before anything runs in it: [adopt] link and [adopt] setup. */
export interface WorktreeSetup {
  link?: string[];
  setup?: string;
}

export interface Prepared {
  ok: boolean;
  /** What was done, one line each (links made, the setup that ran). */
  did: string[];
  /** Why it failed: the step and its stderr tail. */
  problem?: string[];
  /** NS-557: a linked directory holds symlinks that resolve into the main checkout's own sources (a workspace package), so the worktree would run those, not its own. */
  warnings?: string[];
}

/**
 * NS-557: the first symlink at the top of a linked directory (and in its @scope directories) that resolves into the main
 * checkout's tracked tree, outside the linked directory itself: a workspace package, whose source the worktree would then
 * run in place of its own. Cheap: one directory listing, plus one per @scope.
 */
function escapingLink(root: string, rel: string): string | undefined {
  const dir = join(root, rel);
  let realRoot: string, realDir: string;
  try {
    if (!statSync(dir).isDirectory()) return undefined;
    realRoot = realpathSync(root);
    realDir = realpathSync(dir);
  } catch {
    return undefined;
  }
  const look = (parent: string, name: string): string | undefined => {
    const path = join(parent, name);
    try {
      if (!lstatSync(path).isSymbolicLink()) return undefined;
      const target = realpathSync(path);
      if (!(target + "/").startsWith(`${realRoot}/`) || (target + "/").startsWith(`${realDir}/`)) return undefined;
      const inside = target.slice(realRoot.length + 1);
      if (Bun.spawnSync(["git", "check-ignore", "-q", inside], { cwd: root }).exitCode === 0) return undefined;
      return `${join(rel, relative(dir, path))} resolves into the main checkout (${inside})`;
    } catch {
      return undefined;
    }
  };
  for (const name of readdirSync(dir)) {
    if (name.startsWith("@")) {
      try {
        for (const sub of readdirSync(join(dir, name))) {
          const hit = look(join(dir, name), sub);
          if (hit) return hit;
        }
      } catch {}
      continue;
    }
    const hit = look(dir, name);
    if (hit) return hit;
  }
  return undefined;
}

/** The lines worth showing from a failure's output: all when short, else its first lines, the line that says what is missing or wrong, and its last. */
export function tail(text: string, n = 6): string[] {
  const lines = text.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  if (lines.length <= n) return lines;
  const first = lines.slice(0, 3);
  const last = lines.slice(-2);
  const why = lines.slice(3, -2).find((l) => MISSING_DEPENDENCY.test(l) || /\b(error|ENOENT|not found|no such)\b/i.test(l));
  return [...first, ...(why ? [why] : []), "…", ...last];
}

/**
 * A fresh worktree has none of the checkout's git-ignored files (node_modules above all). The repository says what it
 * needs, in .haystack, never from the command line: `link` paths are symlinked from the main checkout, then `setup`
 * (a declared command) runs once in the worktree. A step that cannot be done is a failure to prepare, said as such.
 */
export function prepareWorktree(root: string, worktree: string, s: WorktreeSetup = {}, section = "adopt"): Prepared {
  const did: string[] = [];
  const warnings: string[] = [];
  for (const path of s.link ?? []) {
    const clean = path.replace(/\/+$/, "");
    if (!clean || isAbsolute(clean) || clean.split("/").includes("..")) return { ok: false, did, problem: [`[${section}] link ${JSON.stringify(path)}: a path inside the repository, relative to its root`] };
    const from = join(root, clean);
    const to = join(worktree, clean);
    if (!existsSync(from)) return { ok: false, did, problem: [`[${section}] link ${JSON.stringify(path)}: there is no ${clean} in the main checkout to link`] };
    if (existsSync(to)) {
      did.push(`${clean} is already in the worktree (tracked); not linked`);
      continue;
    }
    mkdirSync(dirname(to), { recursive: true });
    symlinkSync(from, to, statSync(from).isDirectory() ? "dir" : "file");
    did.push(`linked ${clean}`);
    const escaped = escapingLink(root, clean);
    if (escaped) warnings.push(escaped);
  }
  if (s.setup) {
    const r = Bun.spawnSync(["sh", "-c", s.setup], { cwd: worktree, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
    if (r.exitCode !== 0) return { ok: false, did, problem: [`[${section}] setup ${JSON.stringify(s.setup)} exited ${r.exitCode}`, ...tail(r.stderr.toString() || r.stdout.toString())] };
    did.push(`ran setup: ${s.setup}`);
  }
  return { ok: true, did, ...(warnings.length ? { warnings } : {}) };
}

/** Whether output looks like a dependency missing from the worktree (a package or module that is not installed). */
export const MISSING_DEPENDENCY = /Cannot find (package|module)|ModuleNotFoundError|No module named|Module not found|error\[E0463\]|could not find crate/i;
