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
export const PLAY_ON =
  "Carry on, with something new: answer another pal with a different view, or bring in a headline nobody has mentioned yet. Don't agree just to agree, and don't go back over a headline already discussed. One or two sentences.";

export interface PlayOptions {
  rounds?: number;
  members?: string[];
  /** Where the headlines come from (default: text.npr.org, fetched at most once a day). */
  news?: () => Promise<Headline[] | null>;
  onRound?: (round: number, replies: Post[]) => void;
}

export async function play(pals: Pals, opts: PlayOptions = {}): Promise<{ headlines: Headline[]; rounds: Post[][] }> {
  const list = ((await (opts.news ?? (() => todays(pals.box)))()) ?? []).slice(0, 8);
  if (!list.length) return { headlines: [], rounds: [] };
  const members = opts.members ?? pals.list().map((p) => p.name);
  const rounds: Post[][] = [];
  for (let k = 0; k < Math.max(1, opts.rounds ?? 3); k++) {
    const { replies } = await pals.group(PLAYGROUND, members, k === 0 ? PLAY_OPEN(list) : PLAY_ON, FROM, { addressed: members });
    rounds.push(replies);
    opts.onRound?.(k + 1, replies);
    if (!replies.length) break; // nobody had anything to add
  }
  return { headlines: list, rounds };
}
