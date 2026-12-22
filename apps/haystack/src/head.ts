// HEAD's short id, and the file that keeps it (NS-694). Every receipt and cache key names the short id.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { gitText } from "./git.ts";
import { headShaFromFiles, memoized } from "./gitmemo.ts";
import { haystackDir, localState } from "./ledger.ts";

/** HEAD, abbreviated; null outside a repository or before the first commit. Asked once per memoScope (NS-521). */
export function headOf(root: string): string | null {
  return memoized(root, "head", () => {
    // NS-694: finding a unique short id opens every pack (Kyrie, 1,131 packs: 68 ms); the full id is in a file. The short one is kept by it.
    const full = headShaFromFiles(root);
    const kept = full && keptHead(root);
    if (kept && kept.full === full) return kept.short;
    return gitText(root, "rev-parse", "--short", "HEAD") ?? null;
  });
}

function keptHead(root: string): { full: string; short: string } | undefined {
  try {
    const k = JSON.parse(readFileSync(localState(root, "head.json"), "utf8"));
    return typeof k.full === "string" && typeof k.short === "string" && k.short.length >= 4 && k.full.startsWith(k.short) ? k : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps HEAD's short id by its full one, after a run that asked for it; a run that cannot write keeps nothing. */
export function keepHead(root: string, revision: string) {
  const full = headShaFromFiles(root);
  const short = revision.replace(/\+dirty$/, "");
  if (!haystackDir(root) || !full?.startsWith(short) || keptHead(root)?.full === full) return;
  try {
    const path = localState(root, "head.json");
    writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify({ full, short }));
    renameSync(`${path}.${process.pid}.tmp`, path);
  } catch {
    // the next run asks git again
  }
}
