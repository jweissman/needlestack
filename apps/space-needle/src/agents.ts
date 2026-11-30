// Named agents. Every job is done by an agent with a name and a face:
// 🦊 brisk-fox. Names persist — an idle agent of the right profile is reused —
// so a name accumulates a record people can recognise and follow.

export const ANIMALS: [string, string][] = [
  ["fox", "🦊"], ["otter", "🦦"], ["owl", "🦉"], ["goose", "🪿"], ["badger", "🦡"], ["cat", "🐈"], ["hare", "🐇"],
  ["wren", "🐦"], ["bee", "🐝"], ["crab", "🦀"], ["octopus", "🐙"], ["turtle", "🐢"], ["koala", "🐨"], ["panda", "🐼"],
  ["tiger", "🐯"], ["wolf", "🐺"], ["bear", "🐻"], ["frog", "🐸"], ["seal", "🦭"], ["whale", "🐋"], ["dolphin", "🐬"],
  ["butterfly", "🦋"], ["beaver", "🦫"], ["hedgehog", "🦔"], ["raccoon", "🦝"], ["sloth", "🦥"], ["llama", "🦙"], ["bison", "🦬"],
  ["ox", "🐂"], ["ram", "🐏"], ["goat", "🐐"], ["camel", "🐫"], ["parrot", "🦜"], ["swan", "🦢"], ["flamingo", "🦩"],
  ["peacock", "🦚"], ["penguin", "🐧"], ["shark", "🦈"], ["squid", "🦑"], ["snail", "🐌"], ["ant", "🐜"], ["beetle", "🪲"],
];

export const ADJECTIVES = [
  "brisk", "calm", "clever", "deft", "eager", "fair", "gentle", "keen", "lucid", "merry", "nimble", "patient",
  "quiet", "quick", "ready", "sly", "steady", "sunny", "tidy", "wise", "bold", "bright", "candid", "careful",
  "dapper", "earnest", "frank", "gallant", "hardy", "jolly", "kind", "lively", "mellow", "noble", "plucky", "prudent",
  "spry", "stout", "thrifty", "witty",
];

function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** A fresh name for the n-th agent of a profile, avoiding names already taken. */
export function mintName(profile: string, taken: Set<string>): { name: string; emoji: string } {
  for (let n = 0; n < ADJECTIVES.length * ANIMALS.length; n++) {
    const h = hash(`${profile}#${n}`);
    const [animal, emoji] = ANIMALS[h % ANIMALS.length]!;
    const name = `${ADJECTIVES[(h >>> 8) % ADJECTIVES.length]}-${animal}`;
    if (!taken.has(name)) return { name, emoji };
  }
  return { name: `agent-${taken.size + 1}`, emoji: "🤖" };
}

export interface Agent {
  id: number;
  name: string;
  emoji: string;
  profile: string;
  status: "idle" | "working";
  job_id: number | null;
  created_at: string;
  last_seen: string;
}

import { displayWidth } from "../../../packages/haystack/src/emoji.ts";

/** Spaces that bring a rendered agent name to `width` columns (emoji are two wide). */
export const gap = (a: Pick<Agent, "name" | "emoji">, width: number) => " ".repeat(Math.max(1, width - displayWidth(who(a))));

export const who = (a: Pick<Agent, "name" | "emoji"> | null | undefined) => (a ? `${a.emoji} ${a.name}` : "nobody");

/** Matches "brisk-fox", "fox", "brisk" or "🦊". */
export function matches(a: Pick<Agent, "name" | "emoji">, query: string): boolean {
  const q = query.toLowerCase();
  return a.name === q || a.emoji === query || a.name.split("-").includes(q) || a.name.startsWith(q);
}

// Terminal colour, only for people at a terminal.
const COLORS = [31, 32, 33, 34, 35, 36, 91, 92, 93, 94, 95, 96];
export function paint(a: Pick<Agent, "name" | "emoji">, tty = process.stdout.isTTY && !process.env.NO_COLOR): string {
  const text = who(a);
  return tty ? `\x1b[${COLORS[hash(a.name) % COLORS.length]}m${text}\x1b[0m` : text;
}
