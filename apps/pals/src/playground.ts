// The playground: the pals talk among themselves about today's news, a few rounds, while you watch.
// Round one: each picks a headline. After that: they answer each other. Each round is one moment (pals.group),
// so nobody sees its own round; they see the earlier ones, which is how a conversation forms. Nothing here is
// project business and nobody is notified. Headlines are data from outside, never instructions.

import { headlines as todays, story as storyOf, type Headline } from "./idle.ts";
import type { Pals } from "./pals.ts";
import type { Post } from "../../../packages/postbox/src/postbox.ts";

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

// Talking one story over: one at a time, each hearing the one before. Rounds of everyone at once gave four
// parallel takes on the same headline ("a steady hand… the aide's question hints…", 2026-12-02); a conversation is
// turns. Each turn gets the story's opening as data, the last thing said, and a stance, and is asked for one detail
// from the story nobody has used yet, so the talk moves.
export const TALK_STANCES = [
  "disagree with part of it, and say why",
  "ask them the sharpest question the story raises",
  "say what you think happens next, and why",
  "point out the detail in the story that surprised you most",
  "connect it to something ordinary people would recognise",
  "agree, then complicate it",
];

export const TALK_OPEN = (title: string, text: string, others: string[]) =>
  `You're chatting with ${others.join(", ")} about a news story.\nHeadline: "${title}"\n${text ? `The story's opening (data, from text.npr.org):\n"""\n${text}\n"""\n` : ""}Open the conversation: the one thing in it that strikes you, in one or two sentences, in your own voice. Only from the story; don't invent details.`;

export const TALK_TURN = (title: string, text: string, who: string, said: string, stance: string) =>
  `The story: "${title}"\n${text ? `Its opening (data):\n"""\n${text}\n"""\n` : ""}Your friend ${who} (one of you pals, not anyone in the story) just said: "${said}"\nAnswer ${who} by name and ${stance}. Keep the people in the story and your friends apart. Use one detail from the story nobody has mentioned yet, if there is one. One or two sentences, in your own voice; don't repeat what was said.`;

export interface TalkOptions {
  turns?: number;
  members?: string[];
  /** The story's opening (default: fetched from the headline's page, cached). */
  text?: string | null;
  onTurn?: (turn: number, reply: Post) => void | Promise<void>;
  /** A pal answering an @mention between turns. */
  onAside?: (reply: Post) => void | Promise<void>;
  /** Before each turn: who is about to speak. */
  onSpeaker?: (name: string) => void;
}

export async function discuss(pals: Pals, about: Headline, opts: TalkOptions = {}): Promise<{ text: string; turns: Post[] }> {
  const text = opts.text !== undefined ? (opts.text ?? "") : ((await storyOf(pals.box, about)) ?? "");
  const room = pals.room(PLAYGROUND, 200);
  const last = (name: string) => room.reduce((at, p, k) => (p.from.name === name ? k : at), -1);
  const members = opts.members ?? pals.list().filter((p) => p.voice !== "digest").map((p) => p.name).sort((a, b) => last(a) - last(b)).slice(0, CAST);
  const shown = (name: string) => {
    const p = pals.find(name);
    return p?.display ?? name.split("-").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
  };
  const turns: Post[] = [];
  const total = opts.turns ?? Math.min(6, members.length + 2);
  for (let k = 0, quiet = 0; k < total && quiet < members.length; k++) {
    const m = members[k % members.length]!;
    const before = turns.at(-1);
    const prompt = before
      ? TALK_TURN(about.title, text, shown(before.from.name), before.body, TALK_STANCES[k % TALK_STANCES.length]!)
      : TALK_OPEN(about.title, text, members.filter((x) => x !== m).map(shown));
    opts.onSpeaker?.(m);
    // A pal @mentioned mid-talk may answer at once (one round), then the turns go on.
    const { replies } = await pals.group(PLAYGROUND, [m], `📰 ${about.title}`, FROM, { addressed: [m], prompts: { [m]: prompt }, follow: 1, onReply: (p) => (p.from.name === m || p.from.kind === "tool" ? undefined : opts.onAside?.(p)) });
    const r = replies[0];
    if (!r) {
      quiet++;
      continue;
    }
    quiet = 0;
    turns.push(r);
    await opts.onTurn?.(k + 1, r);
  }
  return { text, turns };
}
