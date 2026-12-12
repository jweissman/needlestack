// NS-429: the identity of the worktree's inputs, so a view can say whether a receipt still speaks for what is on disk.
//
// A receipt is evidence for a revision. Edit a tracked file (the register, say) after a passing verify and the
// receipt says nothing about the edited tree. The digest is "clean" when git sees no change; otherwise it is a hash of
// each changed or untracked-not-ignored path and its content. It reads `git status` and hashes only the paths git
// reports, never the whole tree, so a clean tree costs one process.

import { memoized, statusZ } from "./gitmemo.ts";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Beyond this many changed paths, the digest hashes names and sizes only: still different when anything moves, and bounded. */
const CONTENT_LIMIT = 500;

/** "clean", "none" when this is not a git repository, or "dirty:<sha256>" of the changed paths and their contents. */
export function worktreeDigest(root: string): string {
  return memoized(root, "digest", () => digestNow(root));
}

function digestNow(root: string): string {
  const out = statusZ(root);
  if (out === null) return "none";
  if (!out) return "clean";
  const entries = out.split("\0").filter(Boolean);
  const h = createHash("sha256");
  let hashed = 0;
  for (const e of entries) {
    h.update(`${e}\0`);
    // A rename lists its source as a separate field; only the destination exists on disk, and a missing path hashes as absent.
    const path = e.slice(3);
    try {
      const st = statSync(join(root, path));
      if (!st.isFile()) h.update(`dir:${st.size}\0`);
      else if (hashed++ < CONTENT_LIMIT) h.update(readFileSync(join(root, path)));
      else h.update(`size:${st.size}:${st.mtimeMs}\0`);
    } catch {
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
