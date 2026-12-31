// What a process that stays (NS-1076) keeps from one question to the next. Nothing is kept for a time, and nobody has to say that something changed: each
// thing is kept beside the stamp of the files it was made from, and they are looked at again each time it is asked for. A command that runs alone keeps
// nothing, so that it reads as it always did.

import { statSync } from "node:fs";

let store: Map<string, { stamp: string; value: unknown }> | undefined;
/** The most things kept: the least lately asked for goes first. */
const MOST = 4_000;

/** From here on this process answers more than one question. */
export const stay = (): void => void (store ??= new Map());
export const staying = (): boolean => store !== undefined;

/** A file's time cannot tell two writes this close together apart (git's own rule for its index), so what was made from one this young is not kept. */
const YOUNG_MS = 2_000;

/**
 * The files as they are now: size, both times and the inode. The time of change is there because the time of writing can be put back. Undefined while one of them
 * is too young to be told from its next version.
 */
function stampOf(files: string[]): string | undefined {
  const young = Date.now() - YOUNG_MS;
  let stamp = "";
  for (const f of files) {
    const s = statSync(f, { bigint: true, throwIfNoEntry: false });
    if (s && (Number(s.ctimeMs) > young || Number(s.mtimeMs) > young)) return undefined;
    stamp += s ? `${s.size}:${s.mtimeNs}:${s.ctimeNs}:${s.ino}\n` : "-\n";
  }
  return stamp;
}

/** `f()`, or what it gave before if every one of `files` (absolute) is as it was. The look comes before the reading, so a write in between is seen next time. */
export function whileSame<T>(key: string, files: string[], f: () => T): T {
  if (!store) return f();
  const stamp = stampOf(files);
  if (stamp === undefined) return f();
  const was = store.get(key);
  store.delete(key);
  if (was?.stamp === stamp) {
    store.set(key, was); // the last asked for is the last to go
    return was.value as T;
  }
  const value = f();
  store.set(key, { stamp, value });
  if (store.size > MOST) store.delete(store.keys().next().value!);
  return value;
}

/** Thrown where a question would start one of the repository's own commands: the one who asked runs the whole of it itself, in its own place and with its own environment. */
export class RunItYourself extends Error {}
export const notWhileStaying = (what: string): void => {
  if (store) throw new RunItYourself(what);
};

let began = 0;
/** How long the command that is running has taken: from the start of the process, or of this question. */
export const taken = (): number => process.uptime() * 1000 - began;

const between: (() => unknown)[] = [];
/** What a module remembers of one command only, and has to forget before the next. */
export const forgetBetween = (f: () => unknown): void => void between.push(f);
export const nextQuestion = (): void => {
  began = process.uptime() * 1000;
  for (const f of between) f();
};
