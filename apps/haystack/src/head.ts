// The revision a checkout is at: HEAD's short id, the file that keeps it (NS-694), and whether there are changes of its own. Every
// receipt and cache key names the short id.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { gitText } from "./git.ts";
import { headShaFromFiles, inScope, memoized, statusLines, statusZ } from "./gitmemo.ts";
import { haystackDir, localState } from "./ledger.ts";
import { forgetBetween } from "./stays.ts";

/** HEAD, abbreviated; null outside a repository or before the first commit. Asked once per memoScope (NS-521). */
export function headOf(root: string): string | null {
  return memoized(root, "head", () => {
    // NS-694: finding a unique short id opens every pack (Kyrie, 1,131 packs: 68 ms); the full id is in a file. The short one is kept by it.
    const full = headShaFromFiles(root);
    const kept = full && keptHead(root);
    if (kept && kept.full === full) return kept.short;
    const short = gitText(root, "rev-parse", "--short", "HEAD") ?? null;
    if (full && short) answered.set(root, { full, short });
    return short;
  });
}

/** What git itself answered in this process, by repository: the only short ids worth keeping. */
const answered = new Map<string, { full: string; short: string }>();
forgetBetween(() => answered.clear());

function keptHead(root: string): { full: string; short: string } | undefined {
  try {
    const k = JSON.parse(readFileSync(localState(root, "head.json"), "utf8"));
    return typeof k.full === "string" && typeof k.short === "string" && k.short.length >= 4 && k.full.startsWith(k.short) ? k : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keeps HEAD's short id by its full one, after a run that asked git for it; a run that cannot write keeps nothing.
 * NS-703: a run's own revision is not that id. A landing names its worktree's commit by 12 characters, and keeping those made hs and hsr name one commit two ways.
 */
export function keepHead(root: string) {
  const full = headShaFromFiles(root);
  const short = answered.get(root)?.full === full ? answered.get(root)?.short : undefined;
  if (!haystackDir(root) || !short || keptHead(root)?.full === full) return;
  try {
    const path = localState(root, "head.json");
    writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify({ full, short }));
    renameSync(`${path}.${process.pid}.tmp`, path);
  } catch {
    // the next run asks git again
  }
}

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
