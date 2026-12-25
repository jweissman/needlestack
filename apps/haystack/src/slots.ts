// Machine slots (NS-542): a heavy support task takes one of a few slots shared by every checkout and lane on the machine,
// so four agents' parallel suites do not starve a landing's. A slot is an exclusive file `slot-K.lock` in a per-user
// directory, created with O_EXCL and holding who has it. A holder whose process is gone is cleared; nothing is ever killed.
// CI and --pure runs take no slot. Same idea as an adopter's own flock wrapper (scripts/machine/heavy.sh), which a task can
// use instead by wrapping its command.

import { breakStale } from "./lock.ts";
import { isPure } from "./state.ts";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";

export interface Holder {
  pid: number;
  host: string;
  task: string;
  root: string;
  started: number;
}

export interface SlotState {
  slot: number;
  file: string;
  held: boolean;
  holder?: Holder;
  /** Whether the holder's process still exists (undefined when it is on another host, so unknown). */
  alive?: boolean;
}

export interface MachineSetting {
  slots?: number;
  dir?: string;
}

/** Where the slots live: $HAYSTACK_SLOTS_DIR, else [machine] dir, else ~/.cache/haystack/slots. */
export function slotsDir(machine: MachineSetting | undefined, root: string): string {
  const env = process.env.HAYSTACK_SLOTS_DIR;
  if (env) return resolve(env);
  const dir = machine?.dir;
  if (dir) return dir.startsWith("~/") ? join(homedir(), dir.slice(2)) : resolve(root, dir);
  return join(homedir(), ".cache/haystack/slots");
}

export const slotCount = (machine: MachineSetting | undefined) => Math.max(1, Math.floor(machine?.slots ?? 1) || 1);

/** No slot is taken in CI, nor in a --pure run. */
export const slotsOff = () => process.env.CI === "true" || isPure();

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

const fileOf = (dir: string, k: number) => join(dir, `slot-${k}.lock`);

function read(path: string): { seen: string; holder?: Holder } | undefined {
  let seen: string;
  try {
    seen = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  try {
    const h = JSON.parse(seen) as Partial<Holder>;
    if (typeof h.pid === "number") return { seen, holder: { pid: h.pid, host: String(h.host ?? ""), task: String(h.task ?? "?"), root: String(h.root ?? "?"), started: Number(h.started) || Date.now() } };
  } catch {
    // Empty or half-written: its owner is mid-create.
  }
  return { seen };
}

/** Who holds the slots where none is free: what somebody with no time to wait works beside. */
export function heldBy(dir: string, count: number): Holder | undefined {
  const all = listSlots(dir, count);
  return all.every((s) => s.holder && s.alive !== false) ? all[0]!.holder : undefined;
}

/** The slots and who holds them, read without taking any. */
export function listSlots(dir: string, count: number): SlotState[] {
  const out: SlotState[] = [];
  for (let k = 1; k <= count; k++) {
    const file = fileOf(dir, k);
    const r = read(file);
    if (!r) out.push({ slot: k, file, held: false });
    else if (!r.holder) out.push({ slot: k, file, held: true });
    else out.push({ slot: k, file, held: true, holder: r.holder, alive: r.holder.host === hostname() ? isAlive(r.holder.pid) : undefined });
  }
  return out;
}

const waitingFile = (dir: string) => join(dir, `first-${process.pid}.lock`);

/** The landing that waits for a slot and goes before any other run (`first`); the longest wait where there are several. A mark whose process is gone is cleared. */
export function goesFirst(dir: string): Holder | undefined {
  const waiting = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^first-\d+\.lock$/.test(f)).flatMap((f) => {
    const h = read(join(dir, f))?.holder;
    if (!h) return [];
    if (h.host !== hostname() || isAlive(h.pid)) return [h];
    drop(join(dir, f));
    return [];
  });
  return waiting.sort((a, b) => a.started - b.started)[0];
}

const drop = (file: string) => {
  try {
    unlinkSync(file);
  } catch {
    // Already gone.
  }
};

export interface Leftover {
  pid: number;
  /** The hs that ran the command it came from; it is gone. */
  run: number;
  /** How long it has been running, as ps writes it. */
  age: string;
  command: string;
}

/**
 * Processes still running from a run whose hs is gone (NS-671). Every command hs runs carries HAYSTACK_RUN_BY, its hs's pid, and so does what that
 * command starts; hs ends them all when it is stopped, but cannot when it is killed outright. Only named here, never killed: one may be a server
 * somebody wants. Of an environment only that marker is read, and a program that hides its environment (macOS's own, such as sleep) is not seen.
 */
export function leftovers(): Leftover[] {
  const ps = (...args: string[]) => Bun.spawnSync(["ps", ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore" }).stdout.toString().split("\n");
  const from = new Map<number, number>();
  const note = (pid: number, text: string) => {
    const run = Number(text.match(/(?:^|[\s\0])HAYSTACK_RUN_BY=(\d+)/)?.[1]);
    if (run && pid !== process.pid && !isAlive(run)) from.set(pid, run);
  };
  try {
    if (process.platform === "linux")
      for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
        try {
          note(Number(pid), readFileSync(`/proc/${pid}/environ`, "utf8"));
        } catch {
          // Another user's, or gone since.
        }
      }
    else for (const l of ps("-xEww", "-o", "pid=,command=")) note(Number.parseInt(l, 10), l);
    if (!from.size) return [];
    return ps("-ww", "-o", "pid=,etime=,command=", "-p", [...from.keys()].join(",")).flatMap((l) => {
      const m = l.match(/^\s*(\d+)\s+(\S+)\s+(.*)$/);
      return m ? [{ pid: Number(m[1]), run: from.get(Number(m[1]))!, age: m[2]!, command: m[3]! }] : [];
    });
  } catch {
    return []; // No ps: nothing can be named.
  }
}

export const span = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s` : `${s}s`;
};

export interface TakeOptions {
  dir: string;
  slots: number;
  task: string;
  root: string;
  signal?: AbortSignal;
  pollMs?: number;
  /** How often the wait line repeats while waiting long (default a minute). */
  repeatMs?: number;
  /** Where notes go (default stderr). */
  say?: (line: string) => void;
  /** A landing's: while it waits, no other run takes a slot that comes free. */
  first?: boolean;
}

let waitedTotal = 0;
/** NS-612: milliseconds this process has spent waiting for a machine slot so far; a caller takes the difference around what it measures. */
export const slotWaited = () => waitedTotal;

/** The lock file named by HAYSTACK_SLOT, when it still exists and its holder is alive: a descendant of a heavy run already holds a slot. */
function inherited(): string | undefined {
  const path = process.env.HAYSTACK_SLOT;
  if (!path) return undefined;
  const h = read(path)?.holder;
  return h && (h.host !== hostname() || isAlive(h.pid)) ? path : undefined;
}

interface Taken { slot: string; release: () => void }

/** Takes a slot, waits for one, runs `fn` with the lock file's path, and gives it back whatever `fn` does. */
export async function withSlot<T>(o: TakeOptions, fn: (slot: string) => Promise<T>): Promise<T> {
  const { slot, release } = await takeSlot(o);
  try {
    return await fn(slot);
  } finally {
    release();
  }
}

/**
 * One slot for a landing's whole gate: its first heavy part takes it, before any other run that waits, and the gate's end gives it back.
 * Given back after each part, a lane's suite could start between the landing's suite and its parity, and the landing waited for all of it.
 */
export class GateSlot {
  private taken?: Taken;
  async take(o: TakeOptions): Promise<string> {
    return (this.taken ??= await takeSlot({ ...o, task: "landing", first: true })).slot;
  }
  release(): void {
    this.taken?.release();
    this.taken = undefined;
  }
}

/**
 * Takes a slot, waiting for one; whoever takes it releases it. Re-entrant for descendants: a run whose environment names a held slot (HAYSTACK_SLOT, given to the heavy task's child only)
 * takes none and says nothing, so a heavy task run by a heavy task does not wait on its own parent.
 */
async function takeSlot(o: TakeOptions): Promise<Taken> {
  const parent = inherited();
  if (parent) return { slot: parent, release: () => {} };
  const say = o.say ?? ((l: string) => console.error(l));
  mkdirSync(o.dir, { recursive: true });
  const poll = o.pollMs ?? 100;
  const began = Date.now();
  let told = false;
  let lastSaid = 0;
  let mine: string | undefined;
  const me = (): string => JSON.stringify({ pid: process.pid, host: hostname(), task: o.task, root: o.root, started: Date.now() } satisfies Holder);
  const unmark = () => { if (o.first) drop(waitingFile(o.dir)); };
  while (!mine) {
    if (o.signal?.aborted) {
      unmark();
      throw new Error("cancelled while waiting for a machine slot");
    }
    let oldest: Holder | undefined;
    const landing = o.first ? undefined : goesFirst(o.dir);
    for (let k = 1; k <= o.slots && !mine && !landing; k++) {
      const file = fileOf(o.dir, k);
      try {
        const fd = openSync(file, "wx");
        writeFileSync(fd, me());
        closeSync(fd);
        mine = file;
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      const r = read(file);
      if (!r) continue; // released between our attempt and our read: next pass
      const h = r.holder;
      if (h && h.host === hostname() && !isAlive(h.pid)) {
        if (breakStale(file, r.seen)) say(`note: cleared a machine slot held by ${h.task} in ${h.root} (pid ${h.pid} is gone)`);
        k--; // try this slot again
        continue;
      }
      if (h && (!oldest || h.started < oldest.started)) oldest = h;
    }
    if (mine) break;
    if (o.first && !told) writeFileSync(waitingFile(o.dir), me());
    if (Date.now() - lastSaid >= (o.repeatMs ?? 60_000)) {
      told = true;
      lastSaid = Date.now();
      say(landing ? `waiting for a machine slot: the landing in ${landing.root} goes first (pid ${landing.pid}, waiting for ${span(Date.now() - landing.started)})` : oldest ? `waiting for a machine slot: held by ${oldest.task} in ${oldest.root} (pid ${oldest.pid}, for ${span(Date.now() - oldest.started)})` : "waiting for a machine slot");
    }
    await new Promise((r) => setTimeout(r, poll));
  }
  unmark();
  waitedTotal += Date.now() - began;
  if (told) say(`machine slot taken after ${span(Date.now() - began)}`);
  const slot = mine;
  return { slot, release: () => drop(slot) };
}
