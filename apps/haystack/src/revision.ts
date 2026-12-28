// Which revision this checkout is at, and whether it has changes of its own.

import { inScope, memoized, statusLines, statusZ } from "./gitmemo.ts";
import { gitText } from "./git.ts";
import { headOf } from "./head.ts";

/** The revision, asked of git now: two processes, so a run context asks only when something reads it (NS-331). */
export function revisionNow(root: string): string {
  return memoized(root, "revision", () => {
    const rev = headOf(root);
    if (!rev) return "worktree";
    return statusPorcelain(root) ? `${rev}+dirty` : rev;
  });
}

/** `git status --porcelain`, trimmed. Asked once per memoScope (NS-521). */
export function statusPorcelain(root: string): string {
  // Inside a report's scope the one `status -z` answers this too (the same paths, one process).
  if (inScope()) return statusLines(statusZ(root) ?? "").join("\n");
  return gitText(root, "status", "--porcelain") ?? "";
}
