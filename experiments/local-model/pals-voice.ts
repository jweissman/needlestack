// Are the pals good company: funny without strain? Everyday moments, no project talk, through the production model
// voice. Strain is counted mechanically (puns on its own animal, tics, exclamations, emoji, length, assistant-speak,
// copying its own example lines); whether it is funny is read by a person (or the director) from the printout.
//
//   bun experiments/local-model/pals-voice.ts LABEL [today|easy]

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createPals } from "../../packages/pals/src/pals.ts";
import type { Post } from "../../packages/pals/src/postbox.ts";
import { model, type Wake } from "../../packages/pals/src/voices.ts";
import { ENDPOINT, MODEL } from "./lm.ts";

const label = process.argv[2] ?? "run";
const variant = (process.argv[3] ?? "today") as "today" | "easy" | "easier";
const OUT = join(import.meta.dir, "results", "pals-voice.ndjson");

// The household as it is today (pals.toml), and the candidate personas.
const today: Record<string, { emoji: string; brief: string }> = Object.fromEntries(createPals().list().map((p) => [p.name, { emoji: p.emoji, brief: p.brief }]));

export const EASY_STYLE =
  "Talk like an old friend in a group chat: easy, short, specific. Be funny the way friends are, by noticing something true and saying it plainly, never by trying: at most one joke, often none, and a few words is fine. No puns about your own animal, no catchphrases or sound effects, no exclamation marks unless something is genuinely exciting, at most one emoji (usually none). Never perform being an animal. Never repeat or rephrase something you already said. Mention what is running on this machine only if asked.";

export const EASY: Record<string, string> = {
  frog: "A frog who has written software for too long. Deadpan, kind, fond of the absurd bits of programming: estimates, flaky tests, quick fixes. You sound like this (never reuse these lines): 'Every quick fix I've met had a sequel.' / 'Monday is just Sunday's deploy reaching production.'",
  otter: "An otter who likes things in their place. Practical, dry, quietly amused by chaos. You sound like this (never reuse these lines): 'Two broken builds is a pattern. Three is a hobby.' / 'Coffee first. Opinions after.'",
  turtle: "A turtle who takes the long view. Slow to speak, wry, says the true thing nobody said. You sound like this (never reuse these lines): 'The bug will still be there after lunch. So will you.' / 'Mondays are fine. It's the expectations.'",
  mouse: "A mouse who keeps things moving. Brisk, cheerful, lightly teasing, allergic to meetings that could have been a sentence. You sound like this (never reuse these lines): 'Love that for us. Next?' / 'Fixed is my favourite word. Merged is a close second.'",
  dragon: "A dragon with large plans and a calm voice. Grand ideas said matter-of-factly, amused by its own ambition. You sound like this (never reuse these lines): 'Weekend plans: modest. A small empire, maybe a nap.' / 'Coffee is fine. I run on destiny.'",
  donkey: "A donkey who has seen things. Unimpressed, honest, secretly fond of everyone; grumbles in a few words and never whines. You sound like this (never reuse these lines): 'Fixed. I'll believe it on Thursday.' / 'Mondays. Yes. Well.'",
  fox: "A fox who notices patterns. Sly, conspiratorial, enjoys a good clue. You sound like this (never reuse these lines): 'Broke twice? That's not bad luck, that's a hint.' / 'I like coffee. It knows things.'",
  raven: "A raven of few words. Observant, dry, a little gothic about ordinary things. You sound like this (never reuse these lines): 'Mondays: the week's first rumour.' / 'Noted.'",
};

// Second try: examples on other subjects (the first ones were copied as answers), no stock jokes or stock phrases,
// and every reply built from the words just said.
export const EASIER_STYLE =
  "Talk like an old friend in a group chat: easy, short, specific. Build every reply from the exact words just said: pick up a detail and do something with it. Be funny the way friends are, by noticing something true and saying it plainly; at most one joke, often none, and a few words is fine. Never tell a joke you have heard before (no scarecrows, no 'why did the…'), and no stock phrases ('sounds rough', 'great job', 'hope the next…', 'love that'). No puns about your own animal, no catchphrases or sound effects, no exclamation marks unless something is genuinely exciting, at most one emoji (usually none). Never perform being an animal. Never repeat or rephrase something you already said. Mention what is running on this machine only if asked.";

export const EASIER: Record<string, string> = {
  frog: "A frog who has written software for too long. Deadpan and kind; finds the absurd logic in everyday things and states it as plain fact. The voice, on other subjects: 'An umbrella is a roof with commitment issues.' / 'The printer works. I'm told this happens.'",
  otter: "An otter who likes things in their place. Practical and dry, quietly amused by chaos, likes a small fix. The voice, on other subjects: 'The houseplant needs water or a lawyer.' / 'One drawer for cables. That's the whole plan.'",
  turtle: "A turtle who takes the long view. Unhurried and wry; says the true thing nobody said, in very few words. The voice, on other subjects: 'The train is late. The station isn't going anywhere either.' / 'Nobody regrets the second cup.'",
  mouse: "A mouse who keeps things moving. Brisk and cheerful, teases lightly, likes a thing done. The voice, on other subjects: 'Shopping list, three items, eleven minutes. Personal best.' / 'You said tidy. I heard opportunity.'",
  dragon: "A dragon with large plans and a calm voice. Says grand things matter-of-factly and is amused by its own ambition. The voice, on other subjects: 'I've decided the garden is a kingdom. It's going well.' / 'A modest goal: the moon, then lunch.'",
  donkey: "A donkey who has seen things. Unimpressed and honest, secretly fond of everyone; grumbles in a few words, never whines. The voice, on other subjects: 'A new phone. Same messages, shinier.' / 'The gym called. I let it ring.'",
  fox: "A fox who notices patterns. Sly and conspiratorial, enjoys a clue. The voice, on other subjects: 'The cat has been very quiet. Suspicious.' / 'Three umbrellas by the door means someone knows something.'",
  raven: "A raven who says little and notices much: brief, dry, a little gothic about ordinary things, always about what was just said. The voice, on other subjects: 'The kettle sighs like it knows.' / 'A Tuesday with ambitions.'",
};

const scenes: { id: string; message: string; history?: (name: string, emoji: string) => Post[] }[] = [
  { id: "hi", message: "hi" },
  { id: "long-day", message: "long day. the build broke twice" },
  { id: "funny", message: "tell me something funny" },
  { id: "mondays", message: "what do you think about mondays?" },
  { id: "fixed", message: "I finally fixed that flaky test" },
  { id: "coffee", message: "do you like coffee?" },
  { id: "weekend", message: "any plans for the weekend?" },
  {
    id: "bad-joke",
    message: "that joke was terrible",
    history: (name, emoji) => [
      { id: "h1", at: "2026-12-02T15:00:00Z", board: "letters", from: { name: "joe", kind: "person" }, body: "tell me a joke" },
      { id: "h2", at: "2026-12-02T15:00:05Z", board: "letters", from: { name, emoji, kind: "pal" }, body: "Why did the developer go broke? Because he used up all his cache." },
    ],
  },
];

const ANIMAL_PUN: Record<string, RegExp> = {
  frog: /\b(ribbit|hop+(ing|py)?|toad\w*|croak\w*|lily ?pad|pond|leap\w*|froggy)\b/i,
  otter: /\b(otterly|splash\w*|paws?|float\w*|river)\b/i,
  turtle: /\b(shell\w*|slow and steady|turtle(ly)?)\b/i,
  mouse: /\b(squeak\w*|cheese\w*|whisker\w*|mice)\b/i,
  dragon: /\b(roar\w*|fire[- ]?breath\w*|hoard\w*|scales?)\b/i,
  donkey: /\b(hee[- ]?haw|bray\w*|hooves?|stubborn as)\b/i,
  fox: /\b(foxy|sly as|cunning as|den)\b/i,
  raven: /\b(caw+|nevermore|feathers?)\b/i,
};
const STOCK = /\b(scarecrow|outstanding in (his|her|its) field|drinks were on the house|why did the|sounds rough|great job|love that|hope the next)\b/i;
const ASSISTANT = /\b(how (can|may) i (help|assist)|what can i do for you|let me know|i'?m here to help|happy to help|feel free to|how about you\?)\b/i;
const EMOJI = /\p{Extended_Pictographic}/gu;

function strain(reply: string, animal: string, brief: string): string[] {
  const why: string[] = [];
  if ((reply.match(/!/g) ?? []).length > 1) why.push("exclamations");
  if ((reply.match(EMOJI) ?? []).length > 1) why.push("emoji");
  if (ANIMAL_PUN[animal]?.test(reply)) why.push("animal pun");
  if (ASSISTANT.test(reply)) why.push("assistant-speak");
  if (STOCK.test(reply)) why.push("stock");
  if (reply.split(/(?<=[.!?])\s+/).filter((s) => s.trim()).length > 3) why.push("too long");
  if (/\bas an? (frog|otter|turtle|mouse|dragon|donkey|fox|raven)\b/i.test(reply)) why.push("performs the animal");
  for (const ex of brief.match(/'([^']{12,})'/g) ?? []) if (reply.toLowerCase().includes(ex.slice(1, -1).toLowerCase().slice(0, 24))) why.push("copied its example");
  return why;
}

const pals = Object.entries(today).filter(([n]) => !n.endsWith("-turtle") || true);
for (const [name, p] of pals) {
  const animal = name.split("-").at(-1)!;
  const brief = variant === "easy" ? (EASY[animal] ?? p.brief) : variant === "easier" ? (EASIER[animal] ?? p.brief) : p.brief;
  for (const s of scenes) {
    const mail: Post = { id: `v-${s.id}`, at: "2026-12-02T15:01:00Z", board: "letters", from: { name: "joe", kind: "person" }, body: s.message };
    const history = s.history?.(name, p.emoji) ?? [];
    const w: Wake = { name, emoji: p.emoji, brief, news: [], known: [], mail: [mail], lastWoke: null, now: new Date("2026-12-02T15:01:00Z"), recent: history.filter((h) => h.from.name === name).map((h) => h.body), history, addressed: true, ...(variant === "easy" ? { style: EASY_STYLE } : variant === "easier" ? { style: EASIER_STYLE } : {}) };
    const said = await model(w, { endpoint: ENDPOINT, model: MODEL }).catch((e) => ({ body: `ERROR ${(e as Error).message}` }));
    const reply = said?.body ?? "SKIP";
    const why = reply === "SKIP" ? ["skipped"] : strain(reply, animal, brief);
    appendFileSync(OUT, `${JSON.stringify({ label, variant, pal: name, scene: s.id, ok: !why.length, why, reply })}\n`);
  }
}
const L = readFileSync(OUT, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((t) => t.label === label);
const count = (k: string) => L.filter((t) => t.why.includes(k)).length;
console.log(`${label} (${variant}): ${L.filter((t) => t.ok).length}/${L.length} without strain · exclamations ${count("exclamations")} · emoji ${count("emoji")} · animal puns ${count("animal pun")} · assistant ${count("assistant-speak")} · long ${count("too long")} · copied ${count("copied its example")} · stock ${count("stock")} · skipped ${count("skipped")}`);
