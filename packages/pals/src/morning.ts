// Pals wake themselves: everyone reads their sheets and confers in the room,
// then the voice decides whether any of it is news worth interrupting a person
// for, and if so says it once, through its outlets. Pals only read, talk and
// post; nothing here acts on the machine. needle (or anything else) may call
// this as part of waking a whole cluster, but pals need nothing else to do it.

import type { Pals } from "./pals.ts";
import type { Post } from "./postbox.ts";

export interface Morning {
  /** What each pal said in the huddle, in order. */
  huddle: Post[];
  /** The voice that decided about news. */
  voice?: string;
  /** What the voice told the person, if anything. */
  news?: string;
  delivered?: { outlet: string; ok: boolean }[];
}

export interface MorningOptions {
  /** Which pal decides and speaks the news (default: the first pal). */
  voice?: string;
  /** Who the news is for, in the voice's prompt. */
  you?: string;
  /** Shown while waiting on models. */
  busy?: (label: string) => () => void;
}

/** The huddle has its own room, so a person's lounge stays a conversation. */
export const HUDDLE_ROOM = "huddle";

export const HUDDLE_PROMPT =
  "Good morning. You all just woke up. Read what is new on your sheets and tell each other, briefly, what stands out. Skip anything you have nothing to add to.";

export async function wakeUp(pals: Pals, opts: MorningOptions = {}): Promise<Morning> {
  const busy = opts.busy ?? (() => () => {});
  const everyone = pals.list();
  if (!everyone.length) return { huddle: [] };
  const morning = { name: "wake-up", emoji: "🌅", kind: "tool" as const };

  const stop = busy("the pals are waking up");
  const { replies } = await pals
    .group(HUDDLE_ROOM, everyone.map((p) => p.name), HUDDLE_PROMPT, morning, { addressed: everyone.map((p) => p.name), readShelf: true, onlyWithNews: true })
    .finally(stop);

  // The news comes from a pal who reads the sheets: the chosen voice if it does, else whoever brought news.
  const chosen = opts.voice ? pals.find(opts.voice) : undefined;
  const voice = (chosen?.reads.length ? chosen : undefined) ?? pals.find(replies[0]?.from.name ?? "") ?? chosen ?? everyone[0]!;
  if (!replies.length) return { huddle: replies, voice: voice.name };
  const transcript = replies.map((r) => `${r.from.name}: ${r.body}`).join("\n");
  const stopNews = busy(`${voice.name} is deciding what to tell you`);
  const { reply } = await pals
    .talk(voice.name, `The morning huddle:\n${transcript}\n\nIf there is real news for ${opts.you ?? "the person"}, say it in one or two plain sentences. If not, reply SKIP.`, morning)
    .finally(stopNews);
  if (!reply) return { huddle: replies, voice: voice.name };
  const d = await pals.say(voice.name, reply.body, { to: "you", subject: "Morning huddle" });
  return { huddle: replies, voice: voice.name, news: reply.body, delivered: d.outlets.map(({ outlet, ok }) => ({ outlet, ok })) };
}
