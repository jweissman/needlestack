// Names and faces: adjective-animal nicknames with an emoji (🦊 brisk-fox).
// Shared by pals, needle's agents, and anything else that wants a friendly handle.

export interface Named {
  name: string;
  emoji: string;
}

export const ANIMALS: [string, string][] = [
  ["fox", "🦊"], ["otter", "🦦"], ["owl", "🦉"], ["goose", "🪿"], ["badger", "🦡"], ["cat", "🐈"], ["hare", "🐇"],
  ["wren", "🐦"], ["bee", "🐝"], ["crab", "🦀"], ["octopus", "🐙"], ["turtle", "🐢"], ["koala", "🐨"], ["panda", "🐼"],
  ["tiger", "🐯"], ["wolf", "🐺"], ["bear", "🐻"], ["frog", "🐸"], ["seal", "🦭"], ["whale", "🐋"], ["dolphin", "🐬"],
  ["butterfly", "🦋"], ["beaver", "🦫"], ["hedgehog", "🦔"], ["raccoon", "🦝"], ["sloth", "🦥"], ["llama", "🦙"], ["bison", "🦬"],
  ["ox", "🐂"], ["ram", "🐏"], ["goat", "🐐"], ["camel", "🐫"], ["parrot", "🦜"], ["swan", "🦢"], ["flamingo", "🦩"],
  ["peacock", "🦚"], ["penguin", "🐧"], ["shark", "🦈"], ["squid", "🦑"], ["snail", "🐌"], ["ant", "🐜"], ["beetle", "🪲"],
  ["mouse", "🐭"], ["dragon", "🐉"], ["donkey", "🫏"], ["raven", "🐦‍⬛"],
];

/** Adjectives by first letter: every name alliterates (🦊 frisky-fox, 🦋 breezy-butterfly). */
export const ALLITERATIONS: Record<string, string[]> = {
  a: ["able", "agile", "airy", "amiable", "ardent", "artful"],
  b: ["blithe", "bold", "bonny", "brave", "breezy", "bright", "brisk", "bubbly", "buoyant"],
  c: ["calm", "candid", "careful", "cheery", "chipper", "clever", "cosy", "curious"],
  d: ["dapper", "daring", "dashing", "deft", "dreamy", "droll"],
  f: ["fair", "fearless", "fleet", "fond", "frank", "frisky", "funny"],
  g: ["gallant", "genial", "gentle", "glad", "gleeful", "graceful"],
  h: ["happy", "hardy", "hearty", "honest", "hopeful", "humble"],
  k: ["keen", "kind", "kindly", "knowing", "kooky"],
  l: ["lithe", "lively", "loyal", "lucid", "lucky", "lyrical"],
  m: ["merry", "mellow", "mindful", "modest", "mighty", "measured"],
  o: ["obliging", "observant", "open", "orderly", "outgoing"],
  p: ["patient", "peppy", "perky", "playful", "plucky", "polite", "prudent"],
  r: ["radiant", "ready", "restful", "robust", "rosy"],
  s: ["serene", "sincere", "sly", "snappy", "spry", "steady", "stout", "sunny"],
  t: ["tender", "thoughtful", "thrifty", "tidy", "tranquil", "trusty"],
  w: ["warm", "wholesome", "wily", "wise", "wistful", "witty"],
};

export const ADJECTIVES = Object.values(ALLITERATIONS).flat();

const adjectivesFor = (animal: string) => ALLITERATIONS[animal[0]!] ?? ADJECTIVES;

function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** A fresh, alliterative name for the n-th member of a family (e.g. a profile), avoiding names already taken. */
export function mintName(family: string, taken: Set<string>): Named {
  for (let n = 0; n < ADJECTIVES.length * ANIMALS.length; n++) {
    const h = hash(`${family}#${n}`);
    const [animal, emoji] = ANIMALS[h % ANIMALS.length]!;
    const adjectives = adjectivesFor(animal);
    const name = `${adjectives[(h >>> 8) % adjectives.length]}-${animal}`;
    if (!taken.has(name)) return { name, emoji };
  }
  return { name: `agent-${taken.size + 1}`, emoji: "🤖" };
}

/** An alliterative name built around an animal you asked for: "frog" → frisky-frog 🐸. */
export function nameWithAnimal(animal: string, taken: Set<string>, family = "pal"): Named {
  const match = ANIMALS.find(([a]) => a === animal.toLowerCase());
  if (!match) throw new Error(`no animal "${animal}" (have: ${ANIMALS.map(([a, e]) => `${e} ${a}`).join(", ")})`);
  const adjectives = adjectivesFor(match[0]);
  for (let n = 0; n < adjectives.length * 4; n++) {
    const name = `${adjectives[hash(`${family}:${animal}#${n}`) % adjectives.length]}-${match[0]}`;
    if (!taken.has(name)) return { name, emoji: match[1] };
  }
  throw new Error(`every ${animal} name is taken`);
}

/** Does a name alliterate (adjective and animal share a first letter)? */
export const alliterates = (name: string) => {
  const [adj, animal] = name.split("-");
  return !!adj && !!animal && adj[0] === animal[0];
};

export const who = (a: Named | null | undefined) => (a ? `${a.emoji} ${a.name}` : "nobody");

/** Matches "brisk-fox", "fox", "brisk", a prefix, or "🦊". */
export function matches(a: Named, query: string): boolean {
  const q = query.toLowerCase();
  return a.name === q || a.emoji === query || a.name.split("-").includes(q) || a.name.startsWith(q);
}

// Terminal colour, only for people at a terminal.
const COLORS = [31, 32, 33, 34, 35, 36, 91, 92, 93, 94, 95, 96];
export function paint(a: Named, tty = process.stdout.isTTY && !process.env.NO_COLOR): string {
  const text = who(a);
  return tty ? `\x1b[${COLORS[hash(a.name) % COLORS.length]}m${text}\x1b[0m` : text;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const WIDE = /\p{Extended_Pictographic}|[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u;

/** Terminal columns a string occupies: emoji and wide CJK take two. */
export function displayWidth(s: string): number {
  let w = 0;
  for (const { segment } of segmenter.segment(s)) w += WIDE.test(segment) ? 2 : 1;
  return w;
}

/** padEnd by display width. */
export function padTo(s: string, width: number): string {
  return s + " ".repeat(Math.max(0, width - displayWidth(s)));
}

/** Spaces that bring a rendered name to `width` columns. */
export const gap = (a: Named, width: number) => " ".repeat(Math.max(1, width - displayWidth(who(a))));
