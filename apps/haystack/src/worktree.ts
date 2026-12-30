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

/** Dirty proof reuse requires content, including a fresh status read around a test run. A question that runs nothing takes the status already asked (NS-971). */
export function dirtyProofInputs(root: string, revision: string, fresh = true): string | undefined {
  if (!revision.endsWith("+dirty")) return;
  const digest = digestNow(root, true, fresh);
  return digest.startsWith("dirty:") ? digest : undefined;
}

function digestNow(root: string, proof = false, fresh = proof): string {
  const out = statusZ(root, fresh);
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
}

/**
 * NS-810: the symlinks at the top of a dependency directory (and in its @scope and .bin directories) that lead into the
 * checkout's own tracked source: a workspace package. Each is given with the path it leads to, relative to the checkout.
 */
function ownPackages(root: string, rel: string): Map<string, string> {
  const own = new Map<string, string>();
  const dir = join(root, rel);
  const real = realpathSync(dir);
  // A lane's own node_modules may itself be a link to the main checkout's: what it holds then leads there, not here.
  const base = real.endsWith(`/${rel}`) ? real.slice(0, -rel.length - 1) : realpathSync(root);
  const look = (parent: string) => {
    for (const e of readdirSync(join(dir, parent), { withFileTypes: true })) {
      const at = join(parent, e.name);
      if (e.isDirectory() && !parent && (e.name.startsWith("@") || e.name === ".bin")) look(at);
      if (!e.isSymbolicLink()) continue;
      try {
        const target = realpathSync(join(dir, at));
        if (target.startsWith(`${base}/`) && !target.startsWith(`${real}/`)) own.set(at, target.slice(base.length + 1));
      } catch {} // a link to nothing is linked as it is
    }
  };
  look("");
  if (!own.size) return own;
  // What git ignores is not the repository's source: another dependency directory, or something built.
  const r = Bun.spawnSync(["git", "check-ignore", "-z", "--stdin"], { cwd: base, stdin: Buffer.from([...own.values()].join("\0")), stderr: "ignore" });
  if (r.exitCode > 1) return new Map();
  const ignored = new Set(r.stdout.toString().split("\0"));
  for (const [at, target] of own) if (ignored.has(target)) own.delete(at);
  return own;
}

/** Where tools keep what they built, inside a dependency directory. */
const CACHE = ".cache";

/**
 * NS-810: give a worktree the checkout's dependency directory `rel`, and return the workspace packages it takes from
 * itself. The directory is one symlink when it holds no such package and no cache. Otherwise it is a directory of its own, with one
 * symlink per entry, so that what leads into the checkout's source leads to the same path in the worktree: a worktree
 * at another commit runs its own source, never the main checkout's. It has a `.cache` of its own too, empty at first: tools keep there what they
 * built of the files they ran on, and two checkouts at different commits wrote over each other's (NS-1019).
 */
export function linkDependencies(root: string, worktree: string, rel: string): string[] {
  const from = join(root, rel);
  const to = join(worktree, rel);
  mkdirSync(dirname(to), { recursive: true });
  const own = statSync(from).isDirectory() ? ownPackages(root, rel) : new Map<string, string>();
  const cached = existsSync(join(from, CACHE));
  if (!own.size && !cached) {
    symlinkSync(from, to);
    return [];
  }
  const fill = (parent: string) => {
    mkdirSync(join(to, parent));
    for (const name of readdirSync(join(from, parent))) {
      const at = join(parent, name);
      const target = own.get(at);
      if (at === CACHE) mkdirSync(join(to, at));
      else if (target !== undefined) symlinkSync(relative(join(to, parent), join(worktree, target)), join(to, at));
      else if (!parent && [...own.keys()].some((k) => k.startsWith(`${name}/`))) fill(at);
      else symlinkSync(join(from, at), join(to, at));
    }
  };
  fill("");
  const packages = new Set([...own].filter(([at]) => !at.startsWith(".bin/")).map(([, target]) => target));
  // A package may hold a dependency directory of its own, which git ignores and the worktree therefore lacks.
  for (const p of [...packages]) {
    const inner = join(p, "node_modules");
    if (existsSync(join(root, inner)) && existsSync(join(worktree, p)) && !existsSync(join(worktree, inner))) for (const q of linkDependencies(root, worktree, inner)) packages.add(q);
  }
  return [...packages].sort();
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
 * needs, in .haystack, never from the command line: `link` paths are symlinked from the main checkout
 * (its workspace packages excepted: linkDependencies), then `setup`
 * (a declared command) runs once in the worktree. A step that cannot be done is a failure to prepare, said as such.
 */
export function prepareWorktree(root: string, worktree: string, s: WorktreeSetup = {}, section = "adopt"): Prepared {
  const did: string[] = [];
  for (const path of s.link ?? []) {
    const clean = path.replace(/\/+$/, "");
    if (!clean || isAbsolute(clean) || clean.split("/").includes("..")) return { ok: false, did, problem: [`[${section}] link ${JSON.stringify(path)}: a path inside the repository, relative to its root`] };
    const from = join(root, clean);
    const to = join(worktree, clean);
    if (!existsSync(from)) return { ok: false, did, problem: [`[${section}] link ${JSON.stringify(path)}: there is no ${clean} in the main checkout to link`] };
    if (existsSync(to)) {
      did.push(`${clean} is already in the worktree; not linked`);
      continue;
    }
    const own = linkDependencies(root, worktree, clean);
    did.push(`linked ${clean}${own.length ? `, with ${own.length === 1 ? own[0] : `${own.length} workspace packages (${own.slice(0, 2).join(", ")}${own.length > 2 ? ", …" : ""})`} from the worktree itself` : ""}`);
  }
  if (s.setup) {
    const r = Bun.spawnSync(["sh", "-c", s.setup], { cwd: worktree, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
    if (r.exitCode !== 0) return { ok: false, did, problem: [`[${section}] setup ${JSON.stringify(s.setup)} exited ${r.exitCode}`, ...tail(r.stderr.toString() || r.stdout.toString())] };
    did.push(`ran setup: ${s.setup}`);
  }
  return { ok: true, did };
}

/** Whether output looks like a dependency missing from the worktree (a package or module that is not installed). */
export const MISSING_DEPENDENCY = /Cannot find (package|module)|ModuleNotFoundError|No module named|Module not found|error\[E0463\]|could not find crate/i;
