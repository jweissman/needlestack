// What a file holds, known from git without reading it (NS-1058). A fresh worktree has nothing of hs's own yet, so its first `hs verify` read every input:
// 282 MB on the largest adopter. Git's index names the blob of each file, and every worktree of a clone shares one table from blob to the digest hs gave it.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { commonDirOf } from "./gitmemo.ts";

const VERSION = 1;
/** Past this many blobs, those of other states of the tree are let go. */
const MOST = 60_000;

export interface KnownContent {
  /** The digest of a file as it is, or undefined: it is changed, git does not have it, or nobody has read it yet. */
  of(path: string, size: number): string | undefined;
  /** A file that was read: kept only where what was read is the very blob git names, so no filter and no edit under way can put a wrong digest here. */
  learn(path: string, bytes: Uint8Array, digest: string): void;
  keep(): void;
}

/** Undefined where git cannot say, and for a project that is a folder of its checkout: git's status names files from the top. Asked afresh: what a file was at the start of a command may be old. */
export function knownContent(root: string): KnownContent | undefined {
  const common = existsSync(join(root, ".git")) ? commonDirOf(root) : undefined;
  if (!common) return undefined;
  const git = (...args: string[]) => {
    const r = Bun.spawnSync(["git", "--no-optional-locks", ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    return r.exitCode === 0 ? r.stdout.toString().split("\0").filter(Boolean) : undefined;
  };
  // The index first: a file staged and committed after it was read is then still named as changed, or has the stat of before.
  const index = git("ls-files", "-s", "-v", "-z");
  const status = index && git("status", "--porcelain=v1", "-z", "--untracked-files=no");
  if (!status) return undefined;
  const changed = new Set(status.flatMap((f) => [f, f.slice(3)]));
  const blobs = new Map<string, string>();
  for (const line of index) {
    // H: a plain entry, neither skipped nor assumed unchanged. Links are left out: what they lead to is not their blob.
    const m = /^H 100(?:644|755) ([0-9a-f]{40,64}) 0\t/.exec(line);
    const path = m && line.slice(m[0].length);
    if (path && !changed.has(path)) blobs.set(path, m[1]!);
  }
  const file = join(common, "haystack", "content-by-blob.json");
  let known: Record<string, [digest: string, size: number]> = {};
  try {
    const was = JSON.parse(readFileSync(file, "utf8")) as { version?: number; blobs?: typeof known };
    if (was.version === VERSION && was.blobs) known = was.blobs;
  } catch {} // none yet, or not readable: every file is read, as before
  let learned = false;
  return {
    of(path, size) {
      const blob = blobs.get(path);
      const hit = blob && Object.hasOwn(known, blob) ? known[blob] : undefined;
      return hit && hit[1] === size ? hit[0] : undefined;
    },
    learn(path, bytes, digest) {
      const blob = blobs.get(path);
      if (!blob || Object.hasOwn(known, blob)) return;
      if (new Bun.CryptoHasher(blob.length === 40 ? "sha1" : "sha256").update(`blob ${bytes.length}\0`).update(bytes).digest("hex") !== blob) return;
      known[blob] = [digest, bytes.length];
      learned = true;
    },
    keep() {
      if (!learned) return;
      if (Object.keys(known).length > MOST) {
        const here = new Set(blobs.values());
        known = Object.fromEntries(Object.entries(known).filter(([blob]) => here.has(blob)));
      }
      try {
        mkdirSync(dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        writeFileSync(temp, JSON.stringify({ version: VERSION, blobs: known }));
        renameSync(temp, file);
      } catch {} // a table that cannot be written costs the next worktree its reading, no more
    },
  };
}
