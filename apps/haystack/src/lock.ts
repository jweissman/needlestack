// Same-checkout write discipline (NS-423): one writer at a time, and a file is replaced whole or not at all.
// The lock is a file created with O_EXCL under <git common dir>/haystack/locks/ (outside the work tree, so it never
// shows in git status), named for the checkout and the thing locked. Separate clones are not covered: git's merge
// driver (NS-95) handles those. A lock is stale when its process is gone or has not said for a TTL that it is at work
// (withLock says so as it goes, NS-1139); it is broken with a note on stderr. Never hold it across a network call.

import { commonDirOf } from "./gitmemo.ts";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const LOCK_TTL_MS = 30_000;
const WAIT_MS = 15_000;

function lockDir(root: string): string {
  const common = commonDirOf(root);
  // Outside git, the system temp dir: never <root>/.haystack, which is the config file, not a directory.
  return common ? join(common, "haystack/locks") : join(tmpdir(), "haystack-locks");
}

/** Where the lock for `name` in this checkout lives. */
export function lockPath(root: string, name: string): string {
  return join(lockDir(root), `${createHash("sha1").update(resolve(root)).digest("hex").slice(0, 10)}-${name}.lock`);
}

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Who holds the lock `name`, read without taking it: undefined when no one does. `alive` is false for a lock a dead process left. */
export function lockHolder(root: string, name: string): { pid?: number; at?: string; alive: boolean } | undefined {
  let held: { pid?: number; at?: number };
  try {
    held = JSON.parse(readFileSync(lockPath(root, name), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    held = {};
  }
  return { ...(typeof held.pid === "number" ? { pid: held.pid } : {}), ...(typeof held.at === "number" ? { at: new Date(held.at).toISOString() } : {}), alive: typeof held.pid === "number" ? alive(held.pid) : true };
}

const BREAK_TTL_MS = 5_000;

/**
 * Removes the lock at `path` only if it still holds `seen`, the stale contents its caller judged (NS-445). Breakers
 * take `<path>.break` with O_EXCL first, so of two that judged the same stale lock, the second finds the first's new
 * lock (different contents) and leaves it. A rename-based break could not tell: the second rename took the new lock.
 * True when this call removed it.
 */
export function breakStale(path: string, seen: string): boolean {
  const guard = `${path}.break`;
  try {
    closeSync(openSync(guard, "wx"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    try {
      // A breaker that died mid-break leaves its guard: old guards are cleared, and the next pass tries again.
      if (Date.now() - statSync(guard).mtimeMs > BREAK_TTL_MS) unlinkSync(guard);
    } catch {
      // Gone already.
    }
    return false;
  }
  try {
    let now: string;
    try {
      now = readFileSync(path, "utf8");
    } catch {
      return false; // Already gone: nothing to break.
    }
    if (now !== seen) return false; // Someone broke it and took it since: theirs now.
    unlinkSync(path);
    return true;
  } finally {
    unlock(guard); // or cleared as old by another breaker
  }
}

/** One try at the lock file `path`. Not taken: who holds it, or, when that one was stale, whether this call broke it and why. */
export function tryLock(path: string, ttl: number): { taken: boolean; pid?: number; stale?: string; broke?: boolean; mine?: string } {
  try {
    const fd = openSync(path, "wx");
    const mine = JSON.stringify({ pid: process.pid, at: Date.now() });
    writeFileSync(fd, mine);
    closeSync(fd);
    return { taken: true, mine };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  let seen = "";
  let held: { pid?: number; at?: number } = {};
  let lately = 0; // when its holder last said that it is at work
  try {
    seen = readFileSync(path, "utf8");
    held = JSON.parse(seen);
    lately = statSync(path).mtimeMs;
  } catch {
    // Empty or half-written: its owner is mid-create; the caller's clock judges it.
  }
  const dead = typeof held.pid === "number" && !alive(held.pid);
  const old = typeof held.at === "number" && Date.now() - Math.max(held.at, lately) > ttl;
  if (!dead && !old) return { taken: false, pid: held.pid };
  return { taken: false, pid: held.pid, stale: dead ? `pid ${held.pid} is gone` : `older than ${Math.round(ttl / 1000)}s`, broke: breakStale(path, seen) };
}

/** Lets a lock go; one already broken as stale is nothing to release. */
export const unlock = (path: string): void => rmSync(path, { force: true });

/** Runs `fn` holding the exclusive lock `name`; released in `finally`. */
export async function withLock<T>(root: string, name: string, fn: () => Promise<T>, opts: { ttlMs?: number; waitMs?: number } = {}): Promise<T> {
  const path = lockPath(root, name);
  mkdirSync(dirname(path), { recursive: true });
  const until = Date.now() + (opts.waitMs ?? WAIT_MS);
  const ttl = opts.ttlMs ?? LOCK_TTL_MS;
  let t = tryLock(path, ttl);
  for (; !t.taken; t = tryLock(path, ttl)) {
    if (t.broke) console.error(`note: broke a stale lock ${path} (${t.stale})`);
    else if (!t.stale && Date.now() > until) throw new Error(`could not take ${path}: held by pid ${t.pid ?? "?"}; try again, or remove it if that process is gone`);
    else await new Promise((r) => setTimeout(r, t.stale ? 5 : 15));
  }
  // Only while it is still ours: one that was broken all the same is another's now, and is neither kept alive nor removed.
  const ours = () => {
    try {
      return readFileSync(path, "utf8") === t.mine;
    } catch {
      return false;
    }
  };
  const working = setInterval(() => {
    try {
      if (ours()) utimesSync(path, new Date(), new Date());
    } catch {
      // Removed since: nothing to keep.
    }
  }, Math.min(ttl / 4, 60_000));
  working.unref?.();
  try {
    return await fn();
  } finally {
    clearInterval(working);
    if (ours()) unlock(path);
  }
}

/** Replaces a file whole or not at all: a temp file beside it, then a rename. */
export async function writeAtomic(path: string, text: string | Uint8Array): Promise<void> {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await Bun.write(tmp, text);
    renameSync(tmp, path);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // Never written.
    }
    throw e;
  }
}
