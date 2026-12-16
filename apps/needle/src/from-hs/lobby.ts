// The lobby: who is running on this machine, what they run, and why.
//
//   <postbox>/lobby/<id>.json   one presence per running process, rewritten on each heartbeat
//
// Anything long-lived enters the lobby when it starts and leaves when it stops:
// a service (needle serve, pals view), a worker (hs listen), an agent session
// (claude -p for a job), a pal being puppeted over stdio. A presence counts
// only while its process is alive and its heartbeat is fresh; anything else is
// swept on read. The lobby is the one place to answer "what is running here,
// for what?" — and reading it is all anyone (a pal included) can do with it.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { Postbox } from "../../../../packages/postbox/src/postbox.ts";

export type PresenceKind = "service" | "worker" | "agent" | "puppet" | "pal" | "person";

export interface Presence {
  id: string;
  kind: PresenceKind;
  name: string;
  emoji?: string;
  /** What it runs, e.g. "needle serve", "hs listen", "claude -p", "pals stdio". */
  what: string;
  /** Why it is running, in a person's words: "dashboard and actor for needlestack", "NS-77: bin/bootstrap". */
  intent: string;
  pid: number;
  host: string;
  cwd?: string;
  url?: string;
  /** The pal it speaks through or puppets, if any. */
  pal?: string;
  /** The presence that started it (an agent's worker, say). */
  parent?: string;
  /** Free-form detail a reader can show: job, item, repo. Never secrets. */
  detail?: Record<string, string | number>;
  since: string;
  seen: string;
}

export const HEARTBEAT_MS = 20_000;
/** A presence not seen for this long is gone, even if its pid was reused. */
export const STALE_MS = 3 * HEARTBEAT_MS;

const dir = (box: Postbox) => join(box.home, "lobby");
const SAFE = /^[A-Za-z0-9._-]+$/;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: it exists, it is just not ours.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface LobbyOptions {
  now?: () => Date;
  /** Is this pid running? Injected by tests. */
  isAlive?: (pid: number) => boolean;
  host?: string;
}

/** Everyone in the lobby right now, oldest first. Sweeps presences whose process is gone or whose heartbeat stopped. */
export function lobby(box: Postbox, opts: LobbyOptions = {}): Presence[] {
  const d = dir(box);
  if (!existsSync(d)) return [];
  const now = (opts.now ?? (() => new Date()))().getTime();
  const isAlive = opts.isAlive ?? alive;
  const host = opts.host ?? hostname();
  const out: Presence[] = [];
  for (const f of readdirSync(d).filter((f) => f.endsWith(".json"))) {
    const path = join(d, f);
    let p: Presence;
    try {
      p = JSON.parse(readFileSync(path, "utf8")) as Presence;
    } catch {
      continue; // being written; next read will see it
    }
    const stale = now - Date.parse(p.seen) > STALE_MS;
    const dead = p.host === host && !isAlive(p.pid);
    if (stale || dead) {
      try {
        unlinkSync(path);
      } catch {}
      continue;
    }
    out.push(p);
  }
  return out.sort((a, b) => a.since.localeCompare(b.since));
}

export interface Entered {
  presence: Presence;
  /** Changes what the lobby says about this process (a new intent, a url once bound). */
  update(patch: Partial<Omit<Presence, "id" | "since">>): void;
  heartbeat(): void;
  leave(): void;
}

/**
 * Enters the lobby and keeps the presence fresh until `leave()` or process exit.
 * `pid` defaults to this process; pass a child's pid to register it (an agent session).
 */
export function enterLobby(
  box: Postbox,
  p: Omit<Presence, "id" | "pid" | "host" | "since" | "seen"> & { id?: string; pid?: number },
  opts: LobbyOptions & { heartbeatMs?: number } = {},
): Entered {
  const now = opts.now ?? (() => new Date());
  const pid = p.pid ?? process.pid;
  const id = p.id ?? `${p.kind}-${pid}`;
  if (!SAFE.test(id)) throw new Error(`lobby id "${id}" must be letters, digits, '.', '_' or '-'`);
  const at = now().toISOString();
  const presence: Presence = { ...p, id, pid, host: opts.host ?? hostname(), cwd: p.cwd ?? process.cwd(), since: at, seen: at };
  const path = join(dir(box), `${id}.json`);
  let left = false;
  const write = () => {
    if (left) return;
    // If the whole postbox was removed, there is no lobby to be in: stop rather than recreate it.
    if (!existsSync(box.home) && presence.seen !== presence.since) return entered.leave();
    mkdirSync(dir(box), { recursive: true });
    writeFileSync(`${path}.tmp`, `${JSON.stringify(presence, null, 2)}\n`);
    renameSync(`${path}.tmp`, path);
  };
  write();
  const timer = setInterval(() => entered.heartbeat(), opts.heartbeatMs ?? HEARTBEAT_MS);
  timer.unref?.();
  const onExit = () => entered.leave();
  process.once("exit", onExit);
  const entered: Entered = {
    presence,
    update(patch) {
      Object.assign(presence, patch, { seen: now().toISOString() });
      write();
    },
    heartbeat() {
      presence.seen = now().toISOString();
      write();
    },
    leave() {
      if (left) return;
      left = true;
      clearInterval(timer);
      process.off("exit", onExit);
      try {
        unlinkSync(path);
      } catch {}
    },
  };
  return entered;
}

const KIND_ORDER: PresenceKind[] = ["person", "service", "worker", "agent", "puppet", "pal"];

/** One line per presence, grouped by kind: for a terminal, or for a pal to read. */
export function describeLobby(ps: Presence[], now = new Date()): string[] {
  if (!ps.length) return ["Nobody is in the lobby: nothing long-running has registered on this machine."];
  const ago = (iso: string) => {
    const s = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
    return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
  };
  return [...ps]
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.since.localeCompare(b.since))
    .map((p) =>
      [
        `${p.emoji ?? "•"} ${p.name}`,
        `[${p.kind}]`,
        p.what,
        `— ${p.intent}`,
        p.pal ? `(through pal ${p.pal})` : "",
        p.url ? `at ${p.url}` : "",
        `· pid ${p.pid}, up ${ago(p.since)}`,
      ]
        .filter(Boolean)
        .join(" "),
    );
}
