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
// The words around the powers are what the room sees; each power used shows as a quiet marker.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Postbox } from "./postbox.ts";

export interface Space {
  name: string;
  topic?: string;
  pins: { text: string; by: string; at: string }[];
  sources: { url: string; title: string; by: string; at: string }[];
  created_by?: string;
  created_at?: string;
}

export type Power =
  | { kind: "topic"; text: string }
  | { kind: "pin"; text: string }
  | { kind: "source"; url: string; title: string }
  | { kind: "space"; name: string; topic: string };

export const LIMITS = { topic: 100, pin: 200, pins: 12, sources: 20, spaces: 12, perMessage: 2 };
const POWER = /^\s*[*_`>-]*\s*(TOPIC|PIN|SOURCE|SPACE)\s*:\s*(.+?)[*_`]*\s*$/i;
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
    if (word === "TOPIC") powers.push({ kind: "topic", text: rest.slice(0, LIMITS.topic) });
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
