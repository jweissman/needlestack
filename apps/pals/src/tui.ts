// The pals terminal: a themed chat in your pal's colour, a shimmer while it
// thinks, replies that type themselves out, and slash commands. Pals still
// only talk: every command here changes how a pal looks, when it speaks, or
// who you are talking to — never what it can do.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHARACTERS } from "./characters.ts";
import { breathe as breatheLine, face, marker, message, newsCard, rule, titleCard, yourWords } from "./look.ts";
import { describeWorld } from "./voices.ts";
import { displayWidth, type Named } from "../../../packages/postbox/src/names.ts";
import { areaItems, areaOf, mentionsIn, speakers, type Pal, type Pals } from "./pals.ts";
import { Spaces, Todos } from "./spaces.ts";
import { THEMES } from "./themes.ts";
import type { RoomView } from "./view.ts";
import type { Post } from "../../../packages/postbox/src/postbox.ts";
import { newsTrouble } from "./idle.ts";

export type RGB = [number, number, number];

/** Elemental colours by animal: pure-ish reds, greens and blues first, the rest by kind. */
const ANIMAL_COLORS: Record<string, RGB> = {
  mouse: [138, 143, 152], dragon: [224, 64, 42], donkey: [154, 123, 92], raven: [115, 119, 173],
  frog: [40, 200, 90], turtle: [30, 170, 110], beetle: [20, 160, 140], snail: [120, 190, 70], bee: [250, 200, 20],
  fox: [255, 110, 30], tiger: [255, 140, 0], crab: [235, 60, 50], flamingo: [255, 90, 150], parrot: [230, 40, 60],
  whale: [40, 110, 240], dolphin: [40, 160, 255], seal: [90, 140, 220], shark: [70, 120, 200], penguin: [60, 90, 200],
  butterfly: [70, 120, 255], octopus: [200, 60, 200], squid: [240, 90, 120], peacock: [20, 130, 200], swan: [150, 170, 230],
  owl: [150, 110, 230], wolf: [130, 140, 170], bear: [180, 110, 60], otter: [190, 120, 70], beaver: [170, 100, 50],
  raccoon: [140, 140, 150], badger: [160, 160, 160], hedgehog: [190, 140, 90], koala: [150, 150, 170], panda: [90, 90, 90],
  cat: [240, 150, 60], hare: [200, 160, 120], goose: [240, 180, 40], wren: [200, 120, 60], sloth: [170, 140, 100],
  llama: [220, 180, 140], bison: [140, 90, 50], ox: [160, 100, 60], ram: [200, 190, 170], goat: [190, 180, 150],
  camel: [220, 170, 90], ant: [200, 50, 40],
};

function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function hsl(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/** A pal's colour: its own #rrggbb, else its animal's, else one from its name. */
export function palColor(p: Pick<Pal, "name"> & { color?: string }): RGB {
  if (p.color && /^#[0-9a-f]{6}$/i.test(p.color)) return [1, 3, 5].map((i) => parseInt(p.color!.slice(i, i + 2), 16)) as RGB;
  return ANIMAL_COLORS[p.name.split("-").at(-1)!] ?? hsl(hash(p.name) % 360, 0.75, 0.55);
}

export const toHex = (c: RGB) => `#${c.map((n) => n.toString(16).padStart(2, "0")).join("")}`;

/** The name a person sees: a chosen display name, else the id in title case. */
export function displayName(p: { name: string; display?: string }): string {
  return p.display?.trim() || p.name.split("-").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
}

export interface Ink {
  on: boolean;
  fg(c: RGB, s: string): string;
  bold(s: string): string;
  dim(s: string): string;
}

export function ink(on = !!process.stdout.isTTY && !process.env.NO_COLOR): Ink {
  return {
    on,
    fg: (c, s) => (on ? `\x1b[38;2;${c[0]};${c[1]};${c[2]}m${s}\x1b[39m` : s),
    bold: (s) => (on ? `\x1b[1m${s}\x1b[22m` : s),
    dim: (s) => (on ? `\x1b[2m${s}\x1b[22m` : s),
  };
}

const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";

/** One frame of the thinking line: a spinner and a band of light that sweeps across the label in the pal's colour. */
export function shimmerFrame(label: string, frame: number, color: RGB, i = ink()): string {
  const chars = [...label];
  const width = chars.length + 8;
  const at = (frame % width) - 4;
  const lit = chars.map((ch, k) => {
    const d = Math.abs(k - at);
    const t = d > 4 ? 0 : 1 - d / 4; // 1 at the crest, 0 outside the band
    const mix = color.map((v) => Math.round(110 + (Math.min(255, v + 90) - 110) * t)) as RGB;
    return i.fg(mix, ch);
  });
  return `${i.fg(color, SPIN[frame % SPIN.length]!)} ${lit.join("")}`;
}

/** Shows the shimmer until the returned function is called. Silent when not a terminal. */
export function thinking(label: string, color: RGB, out: { write(s: string): unknown; isTTY?: boolean } = process.stdout): () => void {
  if (!out.isTTY || process.env.NO_COLOR) return () => {};
  let frame = 0;
  out.write("\x1b[?25l");
  const draw = () => out.write(`\r\x1b[2K${shimmerFrame(label, frame++, color)}`);
  draw();
  const timer = setInterval(draw, 70);
  return () => {
    clearInterval(timer);
    out.write("\r\x1b[2K\x1b[?25h");
  };
}

/** Writes text as if typed, quickly: the whole reply takes at most `budgetMs`. */
export async function typeOut(text: string, out: { write(s: string): unknown; isTTY?: boolean } = process.stdout, budgetMs = 700): Promise<void> {
  if (!out.isTTY) return void out.write(`${text}\n`);
  const chars = [...text];
  const per = Math.min(14, budgetMs / Math.max(1, chars.length));
  const step = Math.max(1, Math.ceil(chars.length / (budgetMs / Math.max(per, 1))));
  for (let k = 0; k < chars.length; k += step) {
    out.write(chars.slice(k, k + step).join(""));
    await Bun.sleep(per);
  }
  out.write("\n");
}

/** A rounded box in a colour, padded to the widest line (emoji counted as two columns). */
export function box(lines: string[], color: RGB, i = ink()): string[] {
  const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");
  const w = Math.max(...lines.map((l) => displayWidth(plain(l)))) + 2;
  const edge = (a: string, b: string) => i.fg(color, `${a}${"─".repeat(w)}${b}`);
  return [edge("╭", "╮"), ...lines.map((l) => `${i.fg(color, "│")} ${l}${" ".repeat(w - 1 - displayWidth(plain(l)))}${i.fg(color, "│")}`), edge("╰", "╯")];
}

/** Pals @-mentioned in a message: by id (@jolly-frog), any part of it (@frog), or display name without spaces (@ribbit). @all is everyone. */
export function mentions(text: string, all: Pick<Pal, "name" | "display">[]): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/(?:^|\s)@([\p{L}\p{N}_-]+)/gu)) {
    const t = m[1]!.toLowerCase();
    if (t === "all" || t === "everyone") return all.map((p) => p.name);
    for (const p of all)
      if (p.name === t || p.name.split("-").includes(t) || (p.display ?? "").toLowerCase().replace(/\s+/g, "") === t) found.add(p.name);
  }
  return [...found];
}

export interface Slash {
  name: string;
  arg: string;
}

/** `/name Ribbit Sr.` → { name: "name", arg: "Ribbit Sr." }; anything else is not a command. */
export function parseSlash(text: string): Slash | null {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return m ? { name: m[1]!.toLowerCase(), arg: (m[2] ?? "").trim() } : null;
}

/** Words wrapped to `width` columns; a paragraph break stays one. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      if (line && [...line].length + 1 + [...w].length > width) (out.push(line), (line = w));
      else line = line ? `${line} ${w}` : w;
    }
    out.push(line);
  }
  return out;
}

import { COMMANDS } from "./manual.ts";
export { COMMANDS };

const ALIASES: Record<string, string> = { hourly: "0 * * * *", daily: "0 9 * * *", workhours: "0 10-17 * * 1-5" };

export interface ChatIO {
  write(s: string): void;
  lines: AsyncIterable<string>;
  you: Named;
  /** A real terminal: colour, shimmer and typing. Defaults to whether stdout is one. */
  tty?: boolean;
  /** Full screen (screen.ts): a box over the room for lists, and the room's view model for the header and tray. */
  modal?(title: string, lines: string[]): Promise<void>;
  setView?(v: RoomView): void;
  width?(): number;
}

/** The chat loop. `names` empty or several means the shared room. */
export async function chat(pals: Pals, names: string[], io: ChatIO): Promise<void> {
  const tty = io.tty ?? (!!process.stdout.isTTY && !process.env.NO_COLOR);
  const i = ink(tty);
  const out = { write: (t: string) => io.write(t), isTTY: tty };
  const think = (label: string, c: RGB) => (tty ? thinking(label, c, out) : () => {});
  // Who is thinking now, for the tray; and the room's view model, redrawn as things change (full screen only).
  let thinkingNow: string[] = [];
  const refreshView = async () => {
    if (!io.setView) return;
    const { roomView } = await import("./view.ts");
    const { peopleHere } = await import("./ambient.ts");
    const v = roomView(pals, space, { thinking: thinkingNow, people: peopleHere(pals) });
    // One pal, talked to alone: its portrait, and how it is right now.
    if (!room()) {
      const p = members[0]!;
      const t = v.tray.find((x) => x.name === p.name);
      const role = CHARACTERS[p.name.split("-").at(-1) ?? ""]?.role ?? p.brief.split(/(?<=[.!?])\s/)[0]!.slice(0, 60);
      v.portrait = { display: displayName(p), emoji: p.emoji, rgb: palColor(p), mood: role, line: t ? (t.mood === "thinking" ? "thinking…" : t.mood === "asleep" ? "asleep" : t.mood === "dozing" ? "dozing" : t.mood === "chatty" ? "in a chatty mood" : "here") : "" };
    }
    io.setView(v);
  };
  const breathe = (who: Parameters<typeof breatheLine>[0], ink: Ink, w: { write(s: string): void }, doing?: string) => {
    thinkingNow = who.map((p) => p.name);
    void refreshView();
    const stop = breatheLine(who, ink, w, doing);
    return () => {
      stop();
      thinkingNow = [];
      void refreshView();
    };
  };
  // A list: a box over the room in full screen, lines in the room otherwise.
  const panel = async (title: string, body: string[]) => (io.modal ? await io.modal(title, body) : lines(["", ...body, ""]));
  // Posts already in the room, so the live view shows only what is new (from a daemon's turn, or another terminal).
  const seen = new Set<string>();
  const all = () => pals.list();
  let session: { brief?: string } = {};
  let members: Pal[] = (names.length ? names : all().map((p) => p.name)).map((n) => {
    const p = pals.find(n);
    if (!p) throw new Error(`no pal named ${n} (pals list)`);
    return p;
  });
  if (!members.length) throw new Error("nobody lives here yet: pals new --animal frog");
  const room = () => (members.length > 1 ? "everyone" : null);
  // The space this room talks in: the lounge, or one the pals (or you) opened. /spaces, /go NAME.
  const spaces = new Spaces(pals.box);
  let space = "lounge";
  const label = (p: { name: string; emoji?: string; display?: string; color?: string }) => i.fg(palColor(p), `${p.emoji ?? "🤖"} ${i.bold(displayName(p))}`);
  // The room is set like a book: each pal's name in its colour over its words, indented; a pal who goes on does
  // not say its name again. The title card says who is here and what they are (company that can only talk).
  const cols = io.width?.() ?? Math.max(48, Math.min(process.stdout.columns || Number(process.env.COLUMNS) || 88, 96));
  let last: string | null = null;
  const lines = (ls: string[]) => io.write(`${ls.join("\n")}\n`);
  const palOf = (p: Post) => all().find((x) => x.name === p.from.name) ?? { name: p.from.name, emoji: p.from.emoji };
  // A hello from the menagerie's cache (no model call): someone is home when you arrive.
  const hello = (): { p: Pal; text: string } | null => {
    try {
      const cache = JSON.parse(readFileSync(join(pals.box.home, "menagerie.json"), "utf8")) as Record<string, { hello: string }>;
      const here = members.filter((m) => cache[m.name]?.hello);
      const p = here[new Date().getHours() % Math.max(1, here.length)];
      return p ? { p, text: cache[p.name]!.hello } : null;
    } catch {
      return null;
    }
  };

  const banner = () => {
    const mind = pals.mind(members[0]!.name).label;
    if (io.setView) {
      // Full screen: the header and the tray say where you are and who is here; the room opens with a hello.
      void refreshView();
      const h = hello();
      io.write("\n");
      if (h) (lines(message(h.p, h.text, { width: cols, i })), (last = h.p.name));
      return;
    }
    if (room()) {
      const sp = spaces.get(space);
      const card = titleCard({ title: space === "lounge" ? "the lounge" : `#${space}`, members, mind: `they think ${mind}`, width: cols, i });
      // The topic under the title, and the pinned lines before the rule closes.
      if (sp.topic) card.splice(3, 0, `  ${i.dim(sp.topic)}`);
      const pins = sp.pins.slice(-3).map((p) => `  ${i.dim(`📌 ${p.text}`)}`);
      if (pins.length) card.splice(card.length - 2, 0, ...pins);
      lines(card);
    } else {
      const p = members[0]!;
      const role = CHARACTERS[p.name.split("-").at(-1) ?? ""]?.role ?? p.brief.split(/(?<=[.!?])\s/)[0]!;
      lines(titleCard({ title: `${face(p)} ${displayName(p)}`, members: [p], mind: `thinks ${mind}`, width: cols, i, note: `${role} · thinks ${mind}${p.cron ? ` · wakes ${p.cron}` : ""} · can only talk` }).filter((l, k) => k !== 4 && k !== 5));
    }
    const h = hello();
    if (h) (lines(message(h.p, h.text, { width: cols, i })), (last = h.p.name));
    io.write(`${h ? "\n" : ""}  ${i.dim(room() ? "say something · @ one of them · /news · /help" : "say something · /room for everyone · /news · /help")}\n\n`);
  };

  const show = (p: Post) => {
    seen.add(p.id);
    // A system cue (wake-up, headlines, a tool) is a quiet marker, not a voice in the conversation.
    if (p.from.kind === "tool") return (lines([marker(`${p.from.emoji ?? "•"} ${p.body.length < 160 ? p.body : `${p.body.slice(0, 157)}…`}`, i)]), (last = null));
    if (p.from.kind === "person") return (io.write(last ? "\n" : ""), lines(yourWords(p.body, cols, i)), (last = "\u0000you"));
    const who = palOf(p);
    if (last !== p.from.name && last !== null) io.write("\n");
    lines(message(who, p.body, { width: cols, i, continues: last === p.from.name, aside: asideOf(p) }));
    last = p.from.name;
  };

  // An @-reply's name line says whom it answers: "↩ Marion".
  const asideOf = (p: Post) => {
    const to = p.refs?.find((r) => r.startsWith("post:"))?.slice(5);
    const cue = to ? pals.room(space, 60).find((x) => x.id === to) : undefined;
    return cue && cue.from.kind === "pal" ? `↩ ${displayName(palOf(cue))}` : "";
  };
  const reply = async (p: Post) => {
    if (p.id) seen.add(p.id);
    const who = palOf(p);
    if (last !== null) io.write("\n");
    const [head, ...body] = message(who, p.body, { width: cols, i, continues: last === p.from.name, aside: asideOf(p) });
    if (last !== p.from.name) io.write(`${head}\n`);
    const text = (last === p.from.name ? [head!, ...body] : body).join("\n");
    last = p.from.name;
    if (tty) await typeOut(text, out);
    else io.write(`${text}\n`);
  };

  const speak = async (text: string) => {
    // Full screen: the box clears on enter, so your words go into the room here.
    if (io.setView) (io.write(last ? "\n" : ""), lines(yourWords(text, cols, i)));
    last = "\u0000you"; // what follows is a new speaker's, with its name
    const named = mentions(text, all());
    const group = room() || named.length > 0;
    const asked = named.length ? named : members.map((m) => m.name);
    // Who will actually think: the named, or in a room with nobody named the one or two the room picks.
    const thinkers = group && !named.length && members.length > 1 ? speakers(members, text, pals.room(space, 40)) : asked;
    const stop = breathe(thinkers.map((n) => all().find((p) => p.name === n) ?? { name: n }), i, io);
    try {
      if (group) {
        // Mentioned pals are spoken to; with no mentions in a room, each may answer or stay quiet.
        // Replies as they come: a pal @mentioned in one answers next, and the thinking line says who was called on.
        let stopNext = stop;
        let heard = 0;
        // @all opens the floor: one at a time, each seeing what was said, instead of everyone answering at once.
        const floor = /@all\b/i.test(text);
        const { sent, failures } = await pals.group(space, floor ? members.map((m) => m.name) : asked, text, io.you, {
          addressed: floor ? undefined : named,
          ...(floor
            ? {
                floor: 4,
                onTurn: (name: string) => {
                  stopNext();
                  stopNext = breathe([all().find((p) => p.name === name) ?? { name }], i, io);
                },
              }
            : {}),
          onReply: async (p) => {
            heard++;
            stopNext();
            if (p.from.kind === "tool") show(p);
            else await reply(p);
            const called = mentionsIn(p.body, all()).filter((n) => n !== p.from.name);
            stopNext = called.length ? breathe(called.map((n) => all().find((x) => x.name === n)!), i, io) : () => {};
          },
        });
        stopNext();
        seen.add(sent.id);
        // A pal whose mind did not answer says so, quietly; silence is only for pals who chose it.
        for (const f of failures) io.write(`${marker(`${displayName(all().find((p) => p.name === f.pal) ?? { name: f.pal })} couldn't answer: ${f.error.slice(0, 100)}`, i)}\n`);
        if (!heard && !failures.length) io.write(`${marker(floor ? "nobody had anything to add" : named.length ? `${named.map((n) => displayName(all().find((p) => p.name === n) ?? { name: n })).join(" and ")} had nothing to add` : "they let that one pass", i)}\n`);
      } else {
        const { reply: r } = await pals.talk(members[0]!.name, text, io.you, { brief: session.brief });
        stop();
        if (r) await reply(r);
        else io.write(`${marker(`${displayName(members[0]!)} says nothing`, i)}\n`);
      }
    } catch (e) {
      stop();
      io.write(i.fg([230, 60, 60], `(${(e as Error).message})\n`));
    }
  };

  const one = () => {
    if (room()) throw new Error("that works with one pal: /to PAL");
    return members[0]!;
  };
  const refresh = () => (members = members.map((m) => pals.find(m.name) ?? m));

  const command = async (s: Slash): Promise<boolean> => {
    switch (s.name) {
      case "report": {
        // The deliberate chorus: a card from the published items, then one line from each pal about its own area.
        const { reportCard } = await import("./look.ts");
        const owners = all().filter((p) => areaOf(p)?.owns);
        if (!owners.length) {
          io.write(`${marker("nobody here looks after a part of the project yet (pals.toml: area and owns)", i)}\n`);
          return true;
        }
        if (!pals.box.shelf("haystack/*/items").length) {
          io.write(`${marker("no items sheet on the shelf yet: hs publish puts one there", i)}\n`);
          return true;
        }
        const card = reportCard(owners.map((p) => ({ pal: p, area: areaOf(p)!, items: areaItems(pals.box, areaOf(p)!.owns) })), i);
        lines(card);
        last = null;
        const ask = "Report from your area in one sentence: what matters most there today, by item id. If it is quiet, say so.";
        let stop = breathe(owners, i, io, "looking over their parts");
        await pals
          .group(space, owners.map((p) => p.name), "/report", io.you, {
            addressed: owners.map((p) => p.name),
            prompts: Object.fromEntries(owners.map((p) => [p.name, ask])),
            project: true,
            follow: 0,
            powers: false,
            onReply: async (p) => {
              stop();
              await reply(p);
              stop = () => {};
            },
          })
          .finally(() => stop());
        io.write("\n");
        return true;
      }
      case "help":
        await panel("what you can do here", COMMANDS.map(([c, d]) => `${c.padEnd(28)}${io.modal ? d : i.dim(d)}`));
        return true;
      case "todo": {
        const keeper = all().find((p) => p.powers?.includes("todo"));
        if (!keeper) throw new Error('nobody keeps a list yet: give one pal powers = ["todo"] in pals.toml');
        const list = Todos.of(pals.box).of(keeper.name);
        await panel(`${face(keeper)} ${displayName(keeper)}'s list`, list.length ? list.map((t, k) => (t.done_at ? i.dim(`  ✓ ${t.text}`) : `  ${k + 1}. ${t.text}`)) : [i.dim(`  nothing yet: tell ${displayName(keeper)} something that needs doing`)]);
        return true;
      }
      case "theme": {
        if (!s.arg) {
          const now = spaces.get(space).theme ?? spaces.get("lounge").theme ?? "daylight";
          await panel("themes", Object.values(THEMES).map((t) => `${t.name === now ? i.fg(t.accent, "❯") : " "} ${i.fg(t.accent, "███")} ${t.name.padEnd(9)} ${i.dim(t.mood)}`));
          return true;
        }
        const r = spaces.use(space, { kind: "theme", name: s.arg.toLowerCase() }, io.you.name);
        if (!r.ok) throw new Error(r.said);
        io.write(`${marker(`🎨 you ${r.said}`, i)}\n`);
        void refreshView();
        return true;
      }
      case "nudge": {
        const { ambient } = await import("./ambient.ts");
        let stop = breathe(members.slice(0, 1), i, io, "looking up");
        last = null;
        const r = await ambient(pals, { space, force: true, onReply: async (p) => {
            stop();
            stop = () => {};
            if (p.from.kind === "tool") show(p);
            else await reply(p);
          },
        }).finally(() => stop());
        if (!r.replies.length) io.write(`${marker(`${r.pal ? displayName(all().find((p) => p.name === r.pal) ?? { name: r.pal }) : "nobody"} had nothing to add`, i)}\n`);
        return true;
      }
      case "quit":
      case "exit":
        return false;
      case "clear":
        io.write("\x1b[2J\x1b[H");
        banner();
        return true;
      case "news":
      case "play": {
        const { play } = await import("./playground.ts");
        const { headlines } = await import("./idle.ts");
        const list = ((await headlines(pals.box)) ?? []).filter((h) => !/\bNPR\b/.test(h.title)).slice(0, 8);
        const pick = Number.parseInt(s.arg, 10);
        // /news: the card. /news N: they talk that one over. /play: each picks one and they talk.
        if (s.name === "news" && !pick) return (lines(newsCard(list, cols, i)), true);
        const about = s.name === "news" ? list[pick - 1] : undefined;
        if (s.name === "news" && !about) throw new Error(`there are ${list.length} headlines today (/news)`);
        io.write("\n");
        if (about) {
          // One story, talked over in turns: each pal hears the one before and answers it.
          const { discuss } = await import("./playground.ts");
          lines([`  📰 ${i.bold(about.title)}`, ""]);
          let stop = breathe([{ name: "headlines", emoji: "📰" }], i, io, "reading the story");
          last = null;
          const r = await discuss(pals, about, {
            onSpeaker: (name) => (stop(), (stop = breathe([all().find((p) => p.name === name) ?? { name }], i, io))),
            onTurn: async (_k, p) => (stop(), await reply(p)),
            onAside: async (p) => (stop(), await reply(p)),
          }).finally(() => stop());
          if (!r.turns.length) io.write(`${marker("nobody had anything to say about that one", i)}\n`);
          io.write("\n");
          return true;
        }
        const cast = pals.list().filter((p) => p.voice !== "digest");
        let stop = breathe(about ? cast.slice(0, 4) : [{ name: "headlines", emoji: "📰" }], i, io, about ? "reading it" : "reading the paper");
        last = null;
        const r = await play(pals, {
          rounds: 3,
          ...(about ? { news: async () => [about] } : {}),
          onRound: async (_k, replies) => {
            stop();
            for (const p of replies) await reply(p);
            stop = breathe(replies.length ? replies.map(palOf) : cast.slice(0, 1), i, io, "answering each other");
          },
        }).finally(() => stop());
        if (!r.headlines.length) io.write(`${marker(`📰 no headlines today${newsTrouble ? `: ${newsTrouble}` : " (offline?)"}`, i)}\n`);
        io.write("\n");
        return true;
      }
      case "spaces": {
        const out = [""];
        for (const sp of spaces.list()) {
          const by = sp.created_by ? i.dim(` · opened by ${displayName(all().find((p) => p.name === sp.created_by) ?? { name: sp.created_by })}`) : "";
          out.push(`  ${sp.name === space ? i.fg([120, 150, 255], "❯") : " "} ${i.bold(sp.name === "lounge" ? "the lounge" : `#${sp.name}`)}${sp.topic ? `  ${i.dim(sp.topic)}` : ""}${by}`);
          if (sp.pins.length || sp.sources.length) out.push(`      ${i.dim(`${sp.pins.length} pinned · ${sp.sources.length} shared`)}`);
        }
        out.push("", `  ${i.dim("/go NAME to move · /topic, /pin to arrange · /pins to see what's kept")}`);
        await panel("spaces", out.slice(1));
        return true;
      }
      case "go": {
        const name = s.arg.replace(/^#/, "").trim().toLowerCase() || "lounge";
        if (!spaces.list().some((sp) => sp.name === name)) throw new Error(`no space #${name} (/spaces; pals open them with SPACE:, you with /topic in a new one)`);
        space = name;
        last = null;
        if (io.setView) io.write("\x1b[2J");
        banner();
        for (const p of pals.room(space, 6)) show(p);
        return true;
      }
      case "topic":
      case "pin": {
        if (!s.arg) throw new Error(`/${s.name} TEXT`);
        const r = spaces.use(space, s.name === "topic" ? { kind: "topic", text: s.arg } : { kind: "pin", text: s.arg }, io.you.name);
        io.write(`${marker(`${s.name === "topic" ? "🏷️" : "📌"} you ${r.said}`, i)}\n`);
        void refreshView();
        return true;
      }
      case "pins": {
        const sp = spaces.get(space);
        const out = ["", `  ${i.bold(space === "lounge" ? "the lounge" : `#${space}`)}${sp.topic ? `  ${i.dim(sp.topic)}` : ""}`];
        const who = (n: string) => displayName(all().find((p) => p.name === n) ?? { name: n });
        for (const p of sp.pins) out.push(`  📌 ${p.text}  ${i.dim(who(p.by))}`);
        for (const x of sp.sources) out.push(`  🔗 ${x.title}  ${i.dim(`${x.url} · ${who(x.by)}`)}`);
        if (!sp.pins.length && !sp.sources.length) out.push(`  ${i.dim("nothing kept here yet")}`);
        await panel(`kept in ${space === "lounge" ? "the lounge" : `#${space}`}`, out.slice(2));
        return true;
      }
      case "review": {
        // They read the backlog sheet and talk it over in turns; what they ask for goes to Haystack's outbox.
        const { review } = await import("./review.ts");
        const named = mentions(s.arg, all());
        let stop = breathe([{ name: "haystack", emoji: "📋" }], i, io, "reading the backlog");
        last = null;
        io.write("\n");
        const r = await review(pals, {
          members: named,
          onSpeaker: (name) => (stop(), (stop = breathe([all().find((p) => p.name === name) ?? { name }], i, io))),
          onTurn: async (t) => {
            stop();
            await reply({ ...t.post, body: t.said || "…" });
            for (const a of t.asks) lines([`     ${i.fg(palColor(palOf(t.post)), "📮")} ${i.dim("to haystack ·")} ${a.body}`]);
            for (const d of t.dropped) lines([`     ${i.dim(`✗ not sent: ${d}${d.endsWith("(already picked)") ? "" : " (an id that is not on the backlog)"}`)}`]);
          },
        }).finally(() => stop());
        if (!r) io.write(`${marker("no backlog on the shelf yet: hs publish puts one there", i)}\n`);
        else if (r.turns.some((t) => t.asks.length)) io.write(`\n${marker("hs intake shows what Haystack would take · hs intake --apply takes it", i)}\n`);
        io.write("\n");
        return true;
      }
      case "menagerie": {
        const { menagerie, vacancies, renderMenagerie } = await import("./menagerie.ts");
        const stop = think("saying hello", [120, 140, 220]);
        const m = await menagerie(pals, { you: io.you.name }).finally(stop);
        io.write(`${renderMenagerie(m, vacancies(pals), i)}\n`);
        return true;
      }
      case "joke":
        await speak("Tell me a joke!");
        return true;
      case "wake": {
        const p = one();
        const stop = think(`${displayName(p)} is waking up`, palColor(p));
        const d = await pals.wake(p.name).finally(stop);
        if (d.said) await reply({ id: "", at: "", board: "", from: { name: p.name, emoji: p.emoji, kind: "pal" }, body: d.said.body });
        else io.write(i.dim(`${displayName(p)} woke and had nothing to say.\n`));
        return true;
      }
      case "who":
        for (const l of describeWorld(pals.world())) io.write(`${i.dim(l)}\n`);
        return true;
      case "pals":
        for (const p of all()) io.write(`  ${label(p)} ${i.dim(`${p.name} · ${p.voice}${p.cron ? ` · ${p.cron}` : ""}`)}\n`);
        return true;
      case "to": {
        const p = pals.find(s.arg);
        if (!p) throw new Error(`no pal named ${s.arg || "?"} (/pals)`);
        members = [p];
        session = {};
        banner();
        return true;
      }
      case "room":
        members = all();
        banner();
        return true;
      case "history": {
        const n = Number(s.arg) || 10;
        for (const p of room() ? pals.room(space, n) : pals.conversation(one().name, io.you.name, n)) show(p);
        return true;
      }
      case "style": {
        const DEFAULT = (await import("./voices.ts")).DEFAULT_STYLE;
        if (s.arg) pals.setDefaults({ style: s.arg === "reset" ? DEFAULT : s.arg });
        io.write(i.dim(`(every pal: ${pals.defaults().style ?? DEFAULT})\n`));
        return true;
      }
      case "brief":
        session.brief = s.arg || undefined;
        io.write(i.dim(s.arg ? `(for this session: ${s.arg})\n` : "(back to its own brief)\n"));
        return true;
      case "name": {
        const p = pals.update(one().name, { display: s.arg });
        refresh();
        io.write(`${label(p)} ${i.dim(s.arg ? "likes the new name." : "goes by its id again.")}\n`);
        return true;
      }
      case "voice": {
        if (!s.arg) throw new Error("/voice model (or claude, digest)");
        const p = pals.update(one().name, { voice: s.arg });
        refresh();
        io.write(i.dim(`${displayName(p)} speaks through ${s.arg} now.\n`));
        return true;
      }
      case "emoji": {
        if (!s.arg) throw new Error("/emoji 🐸");
        const p = pals.update(one().name, { emoji: s.arg });
        refresh();
        io.write(`${label(p)} ${i.dim("has a new face.")}\n`);
        return true;
      }
      case "color":
      case "colour": {
        const p = pals.update(one().name, { color: s.arg });
        refresh();
        io.write(`${label(p)} ${i.dim(s.arg ? `is ${s.arg} now.` : "is its own colour again.")}\n`);
        return true;
      }
      case "notify": {
        const p = one();
        const on = s.arg !== "off";
        const outlets = on ? [...new Set([...p.outlets, "notify"])] : p.outlets.filter((o) => o !== "notify");
        pals.update(p.name, { outlets });
        refresh();
        io.write(i.dim(on ? `${displayName(p)} will also tap you on the shoulder (system notifications).\n` : `${displayName(p)} stays in the chat.\n`));
        return true;
      }
      case "every": {
        const p = one();
        const cron = s.arg === "off" || !s.arg ? "" : (ALIASES[s.arg] ?? s.arg);
        pals.update(p.name, { cron });
        refresh();
        io.write(i.dim(cron ? `${displayName(p)} wakes ${cron} while pals view, pals daemon or needle serve runs.\n` : `${displayName(p)} wakes only when asked.\n`));
        return true;
      }
      default:
        throw new Error(`no command /${s.name} (/help)`);
    }
  };

  banner();
  const past = room() ? pals.room(space, io.setView ? 30 : 6) : pals.conversation(members[0]!.name, io.you.name, 6);
  for (const p of past) show(p);
  for (const p of pals.room(space, 200)) seen.add(p.id);
  // Full screen, the room is live: what others say turns up (a daemon's turn, another terminal), the tray keeps
  // up with who is about, and when it has been quiet a while the quietest pal may say something (ambient.ts).
  let busy = false;
  const live = io.setView
    ? setInterval(async () => {
        if (busy || !room()) return void refreshView();
        busy = true;
        try {
          const fresh = pals.room(space, 20).filter((p) => !seen.has(p.id) && !(p.from.kind === "person" && p.from.name === io.you.name));
          for (const p of fresh) show(p);
          const { ambient } = await import("./ambient.ts");
          await ambient(pals, { space, onReply: async (p) => void (p.from.kind === "tool" ? show(p) : await reply(p)) });
        } catch {
          // A quiet room stays quiet if a pal's mind is away.
        } finally {
          busy = false;
          void refreshView();
        }
      }, 5_000)
    : null;
  // The prompt sits under a hairline in the room's colours, like the input of a good harness.
  const prompt = () => io.write(tty ? `\n  ${rule(members.map((m) => palColor(m)), cols - 4, i, "─")}\n  ${i.fg([120, 150, 255], "❯")} ` : `${io.you.name} › `);
  if (!io.setView) prompt();
  for await (const raw of io.lines) {
    const text = raw.trim();
    if (text) {
      const s = parseSlash(text);
      busy = true;
      try {
        if (s && !(await command(s))) break;
        if (!s) await speak(text);
      } catch (e) {
        io.write(`${i.fg([230, 60, 60], `  (${(e as Error).message})`)}\n`);
      } finally {
        busy = false;
      }
    }
    if (!io.setView) prompt();
  }
  if (live) clearInterval(live);
}

export const nameOf = (p: Pal) => displayName(p);
