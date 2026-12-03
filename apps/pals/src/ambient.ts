// Ambient turns: the room is not silent until spoken to. When a space has been quiet for a while, the pal who
// has said least lately gets a turn to say something, if it has something to say (it may pass). The pace
// follows the people: every few minutes while someone is here (in the lobby, as the pals terminal puts them),
// about hourly otherwise, and never at night with nobody about. The cue is not posted in the room; only what a
// pal says is, and @-replies may follow as in any exchange.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lobby } from "../../../packages/postbox/src/lobby.ts";
import type { Pal, Pals } from "./pals.ts";
import type { Post } from "../../../packages/postbox/src/postbox.ts";

export const AMBIENT = { withPeople: 6 * 60_000, alone: 60 * 60_000 };

/** People here now: the pals terminal enters the lobby as a person while it is open. */
export function peopleHere(pals: Pals, isAlive?: (pid: number) => boolean): string[] {
  return [...new Set(lobby(pals.box, { isAlive }).filter((p) => p.kind === "person").map((p) => p.name))];
}

/** Whose turn: the pal who spoke least lately (any voice but the digest). */
export function quietest(pals: Pals, household: Pal[]): Pal | undefined {
  const last = (p: Pal) => Date.parse(pals.box.posts({ from: p.name, limit: 1 })[0]?.at ?? "1970-01-01");
  return [...household].sort((a, b) => last(a) - last(b))[0];
}

export interface AmbientResult {
  space: string;
  pal?: string;
  replies: Post[];
  why: string;
}

/** One ambient turn in `space`, if it is due. `force` skips the clock (tests, and /nudge). */
export async function ambient(pals: Pals, o: { space?: string; now?: Date; people?: string[]; force?: boolean; onReply?: (p: Post) => void | Promise<void> } = {}): Promise<AmbientResult> {
  const now = o.now ?? new Date();
  const space = o.space ?? "lounge";
  const people = o.people ?? peopleHere(pals);
  const file = join(pals.box.home, "ambient.json");
  const tried = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, string>) : {};
  const lastSaid = pals.room(space, 1).at(-1)?.at;
  const since = Math.max(Date.parse(lastSaid ?? "1970-01-01"), Date.parse(tried[space] ?? "1970-01-01"));
  const every = people.length ? AMBIENT.withPeople : AMBIENT.alone;
  const h = now.getHours();
  if (!o.force) {
    if (!people.length && (h >= 23 || h < 8)) return { space, replies: [], why: "night, and nobody about" };
    if (now.getTime() - since < every) return { space, replies: [], why: `not quiet long enough (${Math.round((now.getTime() - since) / 60_000)} of ${every / 60_000} min)` };
  }
  const pal = quietest(pals, pals.list().filter((p) => p.voice !== "digest"));
  writeFileSync(file, JSON.stringify({ ...tried, [space]: now.toISOString() }));
  if (!pal) return { space, replies: [], why: "nobody lives here" };
  const mins = lastSaid ? Math.round((now.getTime() - Date.parse(lastSaid)) / 60_000) : null;
  const cue = [
    mins === null ? "The room is new and quiet." : `It has been quiet here for ${mins < 90 ? `${mins} minutes` : `${Math.round(mins / 60)} hours`}.`,
    people.length ? `${people.join(" and ")} ${people.length === 1 ? "is" : "are"} around.` : "Nobody else is around just now.",
    "If something is on your mind (a thought, something from earlier, a question for one of the others by @Name), say it in a line. If not, say nothing.",
  ].join(" ");
  const { replies } = await pals.group(space, [pal.name], cue, { name: "clock", emoji: "🕰️", kind: "tool" }, { addressed: [], quietCue: true, follow: 1, onReply: o.onReply });
  return { space, pal: pal.name, replies, why: replies.length ? "spoke" : "passed" };
}
