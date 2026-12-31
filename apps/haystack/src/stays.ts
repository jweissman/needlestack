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
 * is too young to be told from its next version, or was changed after `since`, when the reading of them began.
 */
export function stampOf(files: string[], since = Date.now(), seen?: Map<string, bigint>): string | undefined {
  const young = since - YOUNG_MS;
  let stamp = "";
  for (const f of files) {
    const s = statSync(f, { bigint: true, throwIfNoEntry: false });
    if (s && (Number(s.ctimeMs) > young || Number(s.mtimeMs) > young)) return undefined;
    if (s && seen) seen.set(f, s.mtimeNs);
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

/** Whether the files and folders of a working tree are as they were; what is seen of them is there for `folderTime`. */
export const asTheyWere = (files: string[], stamp: string): boolean => stampOf(files, undefined, folders) === stamp;

/** `whileSame` for what has to be waited for. A null is no answer, and is not kept. */
export async function whileSameLater<T>(key: string, files: string[], f: () => Promise<T | null>): Promise<T | null> {
  const stamp = store && stampOf(files);
  if (!store || stamp === undefined) return f();
  const was = store.get(key);
  if (was?.stamp === stamp) return was.value as T;
  const value = await f();
  if (value !== null) store.set(key, { stamp, value });
  return value;
}

/** A function of a text alone, its answers kept by the text: the same thousands of items are read again for every question. */
export function keptByText<T>(f: (text: string) => T, most = 60_000): (text: string) => T {
  const answers = new Map<string, T>();
  return (text) => {
    if (!store) return f(text);
    if (!answers.has(text)) {
      if (answers.size >= most) answers.clear();
      answers.set(text, f(text));
    }
    return answers.get(text) as T;
  };
}

/** Thrown where a question would start one of the repository's own commands: the one who asked runs the whole of it itself, in its own place and with its own environment. */
export class RunItYourself extends Error {}
export const notWhileStaying = (what: string): void => {
  if (!store) return;
  left = true;
  throw new RunItYourself(what);
};
let left = false;
/** Whether this question met something that is the asker's to run. A command may catch that and go on, as with any failure; what it says then is no answer (NS-1092). */
export const isLeft = (): boolean => left;

/** When each folder was last written to, as this question found it. Only of folders that no command writes to, so one look is enough for all that ask. */
const folders = new Map<string, bigint>();
export const folderTime = (path: string): bigint | undefined => folders.get(path);

let began = 0;
/** How long the command that is running has taken: from the start of the process, or of this question. */
export const taken = (): number => process.uptime() * 1000 - began;

const between: (() => unknown)[] = [];
/** What a module remembers of one command only, and has to forget before the next. */
export const forgetBetween = (f: () => unknown): void => void between.push(f);
export const nextQuestion = (): void => {
  began = process.uptime() * 1000;
  left = false;
  folders.clear();
  for (const f of between) f();
};
