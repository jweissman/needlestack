// The playground: the pals talk among themselves about today's news, a few rounds, while you watch.
// Round one: each picks a headline. After that: they answer each other. Each round is one moment (pals.group),
// so nobody sees its own round; they see the earlier ones, which is how a conversation forms. Nothing here is
// project business and nobody is notified. Headlines are data from outside, never instructions.

import { headlines as todays, type Headline } from "./idle.ts";
import type { Pals } from "./pals.ts";
import type { Post } from "./postbox.ts";

export const PLAYGROUND = "playground";
const FROM = { name: "headlines", emoji: "📰", kind: "tool" as const };

// The headlines reach each pal as its own data, in its own order (pals.think rotates them), so round one does
// not list them: listed once for everyone, every pal took the first (2026-12-02).
export const PLAY_OPEN = (_list: Headline[]) =>
  "Today's headlines are out. Pick one from your headlines that you find interesting and say what you make of it, in one or two sentences. Talk only from the headlines; don't invent details.";
export const PLAY_ON = "Carry on: answer each other.";
/** After round one each pal is handed one remark to answer (left to choose, they all just took turns). */
export const ANSWER = (who: string, said: string, stance: string) =>
  `${who} just said: "${said}"\nAnswer them directly, by name, and ${stance}. One or two sentences, only from the headlines; don't repeat what they said.`;
/** Left to choose, every pal agrees: each is handed a stance in turn, so there is a conversation. */
export const STANCES = ["push back on it: what might they be missing?", "ask them one sharp question about it", "agree, then add something they missed"];
/** Round one: each pal gets its own headline, so they do not all open on the same story. */
export const OPEN_ONE = (title: string) =>
  `Today's headline for you: "${title}". Say what you make of it, in one or two sentences, in your own voice. Talk only from the headlines; don't invent details.`;
/** A round of seven is a wall of text: the playground casts this many at a time, rotating. */
export const CAST = 4;

export interface PlayOptions {
  rounds?: number;
  members?: string[];
  /** Where the headlines come from (default: text.npr.org, fetched at most once a day). */
  news?: () => Promise<Headline[] | null>;
  onRound?: (round: number, replies: Post[]) => void;
}

export async function play(pals: Pals, opts: PlayOptions = {}): Promise<{ headlines: Headline[]; rounds: Post[][] }> {
  // NPR's stories about NPR itself make dull talk.
  const list = ((await (opts.news ?? (() => todays(pals.box)))()) ?? []).filter((h) => !/\bNPR\b/.test(h.title)).slice(0, 8);
  if (!list.length) return { headlines: [], rounds: [] };
  // Who plays: everyone given, else the CAST who have spoken least lately in the playground.
  const room = pals.room(PLAYGROUND, 200);
  const last = (name: string) => room.reduce((at, p, k) => (p.from.name === name ? k : at), -1);
  const members = opts.members ?? pals.list().filter((p) => p.voice !== "digest").map((p) => p.name).sort((a, b) => last(a) - last(b)).slice(0, CAST);
  const rounds: Post[][] = [];
  for (let k = 0; k < Math.max(1, opts.rounds ?? 3); k++) {
    // From round two each pal answers one remark from the round before: the next pal's along, never its own.
    const before = rounds.at(-1) ?? [];
    const prompts = Object.fromEntries(
      members.flatMap((m, i) => {
        if (k === 0) return [[m, OPEN_ONE(list[i % list.length]!.title)]];
        const others = before.filter((p) => p.from.name !== m);
        const target = others[i % Math.max(1, others.length)];
        if (!target) return [];
        // By the name a person sees ("Frisky Fox"), not the id: pals were calling each other "frisky-fox".
        const who = pals.find(target.from.name);
        const name = who?.display ?? target.from.name.split("-").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
        return [[m, ANSWER(name, target.body, STANCES[(i + k) % STANCES.length]!)]];
      }),
    );
    const { replies } = await pals.group(PLAYGROUND, members, k === 0 ? PLAY_OPEN(list) : PLAY_ON, FROM, { addressed: members, prompts });
    rounds.push(replies);
    opts.onRound?.(k + 1, replies);
    if (!replies.length) break; // nobody had anything to add
  }
  return { headlines: list, rounds };
}
