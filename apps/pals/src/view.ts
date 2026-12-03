// The room as something to show: one view model for the terminal and the page alike. Pure data, no colours
// codes and no markup: who is here and how they are (the tray), what was said (messages, with who answered
// whom), the space's furniture (topic, pins, sources), the keeper's to-do list and the theme. The terminal
// (screen.ts) and the page (page/page.ts, through /api/view) each draw this, and nothing else decides it.

import type { Pal, Pals } from "./pals.ts";
import type { Post } from "../../../packages/postbox/src/postbox.ts";
import { Spaces, Todos } from "./spaces.ts";
import { hexOf, themeOf, type RGB, type Theme } from "./themes.ts";
import { displayName, palColor } from "./tui.ts";

export type Mood = "thinking" | "chatty" | "here" | "dozing" | "asleep";

/** A small sign for each mood, the same in the terminal and on the page. */
export const MOOD_SIGNS: Record<Mood, string> = { thinking: "…", chatty: "♪", here: "•", dozing: "ᶻ", asleep: "ᶻᶻ" };

export interface PalView {
  name: string;
  display: string;
  emoji: string;
  color: string;
  rgb: RGB;
  mood: Mood;
  sign: string;
  /** What it keeps, in a word: "3 to do", "chose dusk". */
  note?: string;
  powers: string[];
  /** When it last spoke, ISO. */
  last?: string;
}

export interface MessageView {
  id: string;
  at: string;
  time: string;
  kind: "pal" | "person" | "tool";
  from: string;
  display: string;
  emoji: string;
  color: string;
  rgb: RGB;
  body: string;
  /** The same speaker goes on: no name line. */
  continues: boolean;
  /** An @-reply: whom it answers. */
  replyTo?: { id: string; display: string };
}

export interface RoomView {
  space: { name: string; title: string; topic?: string; pins: string[]; sources: { title: string; url: string }[] };
  theme: Theme & { hex: Record<"accent" | "frame" | "quiet" | "ground" | "glow", string> };
  tray: PalView[];
  messages: MessageView[];
  todo?: { keeper: string; display: string; emoji: string; items: { text: string; done: boolean }[] };
  /** People here now (the lobby), by name. */
  people: string[];
  hint: string;
  /** One pal, talked to alone: the terminal paints its portrait on the left third. */
  portrait?: { display: string; emoji: string; rgb: RGB; mood: string; line: string };
}

const PERSON: RGB = [170, 175, 190];

export function timeOf(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase().replace(" ", "");
}

/** One post as the room shows it. */
export function messageView(p: Post, prev: Post | undefined, household: Pal[], byId?: Map<string, Post>): MessageView {
  const pal = household.find((x) => x.name === p.from.name);
  const kind = p.from.kind === "pal" ? "pal" : p.from.kind === "tool" ? "tool" : "person";
  const rgb = kind === "pal" ? palColor(pal ?? { name: p.from.name }) : kind === "person" ? PERSON : ([140, 140, 150] as RGB);
  const answers = p.refs?.find((r) => r.startsWith("post:"))?.slice(5);
  const to = answers ? byId?.get(answers) : undefined;
  return {
    id: p.id,
    at: p.at,
    time: timeOf(p.at),
    kind,
    from: p.from.name,
    display: kind === "pal" ? displayName(pal ?? { name: p.from.name }) : p.from.name,
    emoji: pal?.emoji ?? p.from.emoji ?? (kind === "person" ? "🧑" : "•"),
    color: hexOf(rgb),
    rgb,
    body: p.body,
    continues: !!prev && prev.from.name === p.from.name && prev.from.kind === p.from.kind && kind !== "tool" && Date.parse(p.at) - Date.parse(prev.at) < 5 * 60_000,
    ...(to ? { replyTo: { id: to.id, display: displayName(household.find((x) => x.name === to.from.name) ?? { name: to.from.name }) } } : {}),
  };
}

/** How a pal is, from what it did lately and the hour. */
export function moodOf(pal: Pal, last: string | undefined, now: Date, o: { thinking?: Set<string>; people?: number } = {}): Mood {
  if (o.thinking?.has(pal.name)) return "thinking";
  const ago = last ? now.getTime() - Date.parse(last) : Infinity;
  if (ago < 10 * 60_000) return "chatty";
  const h = now.getHours();
  if (h >= 23 || h < 7) return o.people ? "dozing" : "asleep";
  return ago < 2 * 3_600_000 || o.people ? "here" : "dozing";
}

export function roomView(pals: Pals, space: string, o: { limit?: number; thinking?: string[]; now?: Date; people?: string[] } = {}): RoomView {
  const now = o.now ?? new Date();
  const household = pals.list().filter((p) => p.voice !== "digest");
  const spaces = new Spaces(pals.box);
  const sp = spaces.get(space);
  const theme = themeOf(sp.theme ?? spaces.get("lounge").theme);
  const posts = pals.room(space, o.limit ?? 60);
  const byId = new Map(posts.map((p) => [p.id, p]));
  const thinking = new Set(o.thinking ?? []);
  const people = o.people ?? [];
  const todos = Todos.of(pals.box);
  const keeper = household.find((p) => p.powers?.includes("todo"));
  const tray: PalView[] = household.map((p) => {
    const last = pals.box.posts({ from: p.name, limit: 1 })[0]?.at;
    const mood = moodOf(p, last, now, { thinking, people: people.length });
    const open = p.powers?.includes("todo") ? todos.of(p.name).filter((t) => !t.done_at).length : 0;
    const rgb = palColor(p);
    return {
      name: p.name,
      display: displayName(p),
      emoji: p.emoji,
      color: hexOf(rgb),
      rgb,
      mood,
      sign: MOOD_SIGNS[mood],
      ...(open ? { note: `${open} to do` } : p.powers?.includes("theme") ? { note: `keeps it ${theme.name}` } : {}),
      powers: p.powers ?? [],
      ...(last ? { last } : {}),
    };
  });
  return {
    space: { name: space, title: space === "lounge" ? "the lounge" : `#${space}`, topic: sp.topic, pins: sp.pins.map((p) => p.text), sources: sp.sources.map(({ title, url }) => ({ title, url })) },
    theme: { ...theme, hex: { accent: hexOf(theme.accent), frame: hexOf(theme.frame), quiet: hexOf(theme.quiet), ground: hexOf(theme.ground), glow: hexOf(theme.glow) } },
    tray,
    messages: posts.map((p, k) => messageView(p, posts[k - 1], household, byId)),
    ...(keeper ? { todo: { keeper: keeper.name, display: displayName(keeper), emoji: keeper.emoji, items: todos.of(keeper.name).map((t) => ({ text: t.text, done: !!t.done_at })) } } : {}),
    people,
    hint: household.length > 1 ? "say something · @ one of them · /help" : "say something · /help",
  };
}
