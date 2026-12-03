// Spaces: the rooms pals and people talk in, with a little furniture. A space has a topic, a few pinned lines and
// a shelf of shared sources. Pals may arrange their own spaces (docs/decisions/2026-12-02-pals-propose.md, "powers
// over their own spaces"): these are writes to the postbox, the pals' own communication space, never to the
// system. A power is a line in what a pal says, in a closed vocabulary, applied here within limits:
//
//   TOPIC: what this space is about now         (at most 100 characters)
//   PIN: a line worth keeping in view           (the newest 12 stay)
//   SOURCE: https://… — what it is              (http(s) only; never fetched by being shared; the newest 20 stay)
//   SPACE: name — what it is for                (a new space; at most 12 in all)
//
// Two more belong to one pal each, by the person's choice (pals.toml: powers = ["todo"] or ["theme"]):
//
//   TODO: something to do                       (the keeper's list: at most 20 open)
//   DONE: something on the list                 (ticks off the closest match)
//   THEME: dusk                                 (how the space looks: themes.ts)
//
// The words around the powers are what the room sees; each power used shows as a quiet marker.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { THEMES } from "./themes.ts";

export interface Space {
  name: string;
  topic?: string;
  pins: { text: string; by: string; at: string }[];
  sources: { url: string; title: string; by: string; at: string }[];
  /** How it looks (themes.ts); the lounge's theme is the household's. */
  theme?: string;
  created_by?: string;
  created_at?: string;
}

export type Power =
  | { kind: "topic"; text: string }
  | { kind: "pin"; text: string }
  | { kind: "source"; url: string; title: string }
  | { kind: "space"; name: string; topic: string }
  | { kind: "theme"; name: string }
  | { kind: "todo"; text: string }
  | { kind: "done"; text: string };

/** Powers every pal has in a room; the rest are given to one pal at a time (Pal.powers). */
export const COMMON_POWERS = ["topic", "pin", "source", "space"] as const;
export const OWN_POWERS = ["todo", "theme"] as const;

/** The quiet marker each power leaves in the room. */
export const POWER_FACES: Record<Power["kind"], string> = { topic: "🏷️", pin: "📌", source: "🔗", space: "✨", theme: "🎨", todo: "📝", done: "✅" };

export const LIMITS = { topic: 100, pin: 200, pins: 12, sources: 20, spaces: 12, perMessage: 2, todo: 20 };
const POWER = /^\s*[*_`>-]*\s*(TOPIC|PIN|SOURCE|SPACE|THEME|TODO|DONE)\s*:\s*(.+?)[*_`]*\s*$/i;
const DASH = /\s+(?:—|–|-{1,2})\s+/;

/** A pal's words split into what the room sees and the powers it used (at most two per message). */
export function splitPowers(body: string): { said: string; powers: Power[] } {
  const said: string[] = [];
  const powers: Power[] = [];
  for (const line of body.split("\n")) {
    const m = POWER.exec(line);
    if (!m) {
      said.push(line);
      continue;
    }
    const word = m[1]!.toUpperCase();
    const rest = m[2]!.trim();
    if (powers.length >= LIMITS.perMessage) continue;
    if (word === "THEME") powers.push({ kind: "theme", name: rest.toLowerCase().replace(/[^a-z]/g, "") });
    else if (word === "TODO") powers.push({ kind: "todo", text: rest.replace(/^["“]|["”]$/g, "").slice(0, LIMITS.pin) });
    else if (word === "DONE") powers.push({ kind: "done", text: rest.replace(/^["“]|["”]$/g, "").slice(0, LIMITS.pin) });
    else if (word === "TOPIC") powers.push({ kind: "topic", text: rest.slice(0, LIMITS.topic) });
    else if (word === "PIN") powers.push({ kind: "pin", text: rest.replace(/^["“]|["”]$/g, "").slice(0, LIMITS.pin) });
    else if (word === "SOURCE") {
      const url = /https?:\/\/[^\s)>\]]+/.exec(rest)?.[0];
      if (url) powers.push({ kind: "source", url, title: rest.replace(url, "").replace(DASH, " ").replace(/^[\s—–:-]+|[\s—–:-]+$/g, "").slice(0, 120) || url });
    } else {
      const [name = "", ...topic] = rest.split(DASH);
      const slug = name.toLowerCase().replace(/^#/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);
      if (slug.length >= 2) powers.push({ kind: "space", name: slug, topic: topic.join(" ").slice(0, LIMITS.topic) });
    }
  }
  return { said: said.join("\n").trim(), powers };
}

export class Spaces {
  readonly file: string;
  constructor(box: Postbox) {
    this.file = join(box.home, "spaces.json");
  }

  private load(): Record<string, Space> {
    if (!existsSync(this.file)) return {};
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Space>;
    } catch {
      return {};
    }
  }

  private save(all: Record<string, Space>) {
    writeFileSync(`${this.file}.tmp`, `${JSON.stringify(all, null, 2)}\n`);
    renameSync(`${this.file}.tmp`, this.file);
  }

  /** A space, as it stands (an empty one for a room nobody furnished: the lounge always exists). */
  get(name: string): Space {
    return this.load()[name] ?? { name, pins: [], sources: [] };
  }

  list(): Space[] {
    const all = this.load();
    if (!all.lounge) all.lounge = { name: "lounge", pins: [], sources: [] };
    return Object.values(all).sort((a, b) => (a.name === "lounge" ? -1 : b.name === "lounge" ? 1 : (a.created_at ?? "").localeCompare(b.created_at ?? "")));
  }

  /** Uses a power in a space; returns what happened, in words, or why not. */
  use(space: string, power: Power, by: string, now = new Date()): { ok: boolean; said: string } {
    const all = this.load();
    const at = now.toISOString();
    // A new space is checked before anything is made; every other power furnishes the space it is used in.
    const s = power.kind === "space" ? undefined! : (all[space] ??= { name: space, pins: [], sources: [] });
    switch (power.kind) {
      case "theme":
        if (!THEMES[power.name]) return { ok: false, said: `no theme ${power.name} (${Object.keys(THEMES).join(", ")})` };
        if (s.theme === power.name) return { ok: false, said: `already ${power.name}` };
        s.theme = power.name;
        this.save(all);
        return { ok: true, said: `made it ${power.name}: ${THEMES[power.name]!.mood}` };
      case "todo":
      case "done":
        return new Todos(this.file.replace(/spaces\.json$/, "todo.json")).use(by, power, now);
      case "topic":
        if (!power.text) return { ok: false, said: "an empty topic" };
        s.topic = power.text;
        this.save(all);
        return { ok: true, said: `set the topic: ${power.text}` };
      case "pin":
        if (!power.text || s.pins.some((p) => p.text === power.text)) return { ok: false, said: "already pinned" };
        s.pins = [...s.pins, { text: power.text, by, at }].slice(-LIMITS.pins);
        this.save(all);
        return { ok: true, said: `pinned “${power.text}”` };
      case "source":
        if (s.sources.some((x) => x.url === power.url)) return { ok: false, said: "already shared" };
        s.sources = [...s.sources, { url: power.url, title: power.title, by, at }].slice(-LIMITS.sources);
        this.save(all);
        return { ok: true, said: `shared ${power.title} (${power.url})` };
      case "space":
        if (all[power.name]) return { ok: false, said: `#${power.name} is already a space` };
        if (Object.keys(all).length >= LIMITS.spaces) return { ok: false, said: "there are enough spaces" };
        all[power.name] = { name: power.name, topic: power.topic || undefined, pins: [], sources: [], created_by: by, created_at: at };
        this.save(all);
        return { ok: true, said: `opened #${power.name}${power.topic ? `: ${power.topic}` : ""}` };
    }
  }
}

export interface Todo {
  text: string;
  at: string;
  done_at?: string;
}

/** A pal's to-do list: the keeper writes it with TODO and DONE lines; everyone sees it; a person reads it with /todo. */
export class Todos {
  constructor(readonly file: string) {}

  static of(box: Postbox) {
    return new Todos(join(box.home, "todo.json"));
  }

  private load(): Record<string, Todo[]> {
    if (!existsSync(this.file)) return {};
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Todo[]>;
    } catch {
      return {};
    }
  }

  /** The list a pal keeps: open items first, then the last few done. */
  of(pal: string): Todo[] {
    const all = this.load()[pal] ?? [];
    return [...all.filter((t) => !t.done_at), ...all.filter((t) => t.done_at).slice(-3)];
  }

  use(pal: string, power: { kind: "todo" | "done"; text: string }, now = new Date()): { ok: boolean; said: string } {
    const all = this.load();
    const list = (all[pal] ??= []);
    const open = list.filter((t) => !t.done_at);
    const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    if (!power.text.trim()) return { ok: false, said: "nothing to write down" };
    if (power.kind === "todo") {
      if (open.some((t) => key(t.text) === key(power.text))) return { ok: false, said: "already on the list" };
      if (open.length >= LIMITS.todo) return { ok: false, said: "the list is full" };
      list.push({ text: power.text, at: now.toISOString() });
    } else {
      // The closest open item: the same words, or one that contains (or is contained by) them, or a number.
      const n = Number.parseInt(power.text, 10);
      const k = key(power.text);
      const hit = (n > 0 && open[n - 1]) || open.find((t) => key(t.text) === k) || open.find((t) => key(t.text).includes(k) || k.includes(key(t.text)));
      if (!hit) return { ok: false, said: `nothing on the list like “${power.text}”` };
      hit.done_at = now.toISOString();
      power = { ...power, text: hit.text };
    }
    // Done items fade: the newest dozen are kept.
    const done = list.filter((t) => t.done_at);
    all[pal] = [...list.filter((t) => !t.done_at), ...done.slice(-12)];
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, `${JSON.stringify(all, null, 2)}\n`);
    renameSync(`${this.file}.tmp`, this.file);
    return { ok: true, said: power.kind === "todo" ? `wrote down “${power.text}”` : `ticked off “${power.text}”` };
  }
}
