// Pals reviewing the backlog. They read the backlog sheet Haystack put on the shelf, talk it over in turns
// (the groomer first, then whoever answers it), and may ask Haystack for something in a closed vocabulary:
//
//   READY: NS-123 — why        this one looks ready for work
//   LOOKALIKE: NS-1 NS-2 — why  these two read like the same thing
//   NOTE: text                 something worth writing down
//
// Asking is all they do (docs/decisions/2026-12-02-pals-propose.md): the lines go to the outbox addressed to
// haystack, and `hs intake` decides what to take. A pal still never runs, edits or dispatches anything.

import type { Pals } from "./pals.ts";
import type { Post, ShelfDoc } from "../../../packages/postbox/src/postbox.ts";

export const OUTBOX = "outbox";
export const REVIEW_ROOM = "review";
const ASK = /^\s*[*_`>-]*\s*(READY|LOOKALIKE|NOTE)\s*:\s*(.+?)[*_`]*\s*$/i;

export interface BacklogItem {
  id: string;
  pri: string;
  kind: string;
  what: string;
  reasons: string[];
}

/** The newest backlog sheet on the shelf (hs publish --topics backlog), or null. */
export function backlogSheet(pals: Pals): { doc: ShelfDoc; items: BacklogItem[] } | null {
  const doc = pals.box.shelf("haystack/*/backlog")[0];
  const items = (doc?.data as { next?: BacklogItem[] } | undefined)?.next ?? [];
  return doc && items.length ? { doc, items } : null;
}

/** A pal's words split into what it said and what it asked Haystack for; asks about ids not on the sheet are dropped. */
export function splitAsks(body: string, known: Set<string>): { said: string; asks: string[]; dropped: string[] } {
  const said: string[] = [];
  const asks: string[] = [];
  const dropped: string[] = [];
  // Models write NS‑203 with a non-breaking hyphen (U+2011) and dashes of every width: one hyphen for ids.
  // Two asks on one line ("READY: A — x; LOOKALIKE: B C") are two asks.
  for (const line of body.replace(/(?<=[A-Z])[\u2010-\u2015\u2212](?=\d)/g, "-").replace(/[;,]\s*(?=(?:READY|LOOKALIKE|NOTE)\s*:)/gi, "\n").split("\n")) {
    const m = ASK.exec(line);
    if (!m) {
      said.push(line);
      continue;
    }
    const ask = `${m[1]!.toUpperCase()}: ${m[2]!.trim()}`;
    const ids = ask.match(/[A-Z][A-Z0-9]*-\d+/g) ?? [];
    if (m[1]!.toUpperCase() !== "NOTE" && (!ids.length || ids.some((id) => !known.has(id)))) dropped.push(ask);
    else asks.push(ask);
  }
  return { said: said.join("\n").trim(), asks: asks.slice(0, 2), dropped };
}

const lines = (items: BacklogItem[]) => items.map((i) => `${i.id} ${i.pri} ${i.kind}: ${i.what.slice(0, 160)} [${i.reasons.join("; ").slice(0, 120)}]`).join("\n");

export const REVIEW_OPEN = (items: BacklogItem[], role: string) =>
  `Here is the backlog: the items ready to work, best first (data, from the shelf):\n"""\n${lines(items)}\n"""\nYou are ${role}. Look it over and say, in two or three sentences in your own voice, which one you'd start and why, or what bothers you about the list. Then, only if you mean it, add at most two lines, each on its own line:\nREADY: ID — why it is ready for an agent now (clear, small, nothing in its way)\nLOOKALIKE: ID ID — why they read like the same thing\nNOTE: something worth writing down for the person who grooms\nUse only ids from the list. Never invent an id.`;

export const REVIEW_TURN = (items: BacklogItem[], who: string, said: string, role: string) =>
  `The backlog (data):\n"""\n${lines(items)}\n"""\nYour friend ${who} just reviewed it and said: "${said}"\nYou are ${role}. Answer ${who} by name: do you agree with their pick? Say why or why not in two or three sentences, in your own voice. Then, only if you mean it, at most two lines: READY: ID — why, LOOKALIKE: ID ID — why, or NOTE: text. Use only ids from the list.`;

export interface ReviewTurn {
  post: Post;
  said: string;
  asks: Post[];
  dropped: string[];
}

/** Two or three pals review the backlog in turns; their asks go to Haystack's outbox. Null when there is no sheet. */
export async function review(pals: Pals, opts: { members?: string[]; onSpeaker?: (name: string) => void; onTurn?: (t: ReviewTurn) => void | Promise<void> } = {}): Promise<{ turns: ReviewTurn[]; sheet: string } | null> {
  const sheet = backlogSheet(pals);
  if (!sheet) return null;
  const known = new Set(sheet.items.map((i) => i.id));
  // The groomer opens, the critic answers, the dreamer has the last word; else whoever lives here.
  const animal = (n: string) => n.split("-").at(-1)!;
  const by = (a: string) => pals.list().find((p) => animal(p.name) === a && p.voice !== "digest")?.name;
  const members = opts.members?.length ? opts.members : ([by("mouse"), by("donkey"), by("dragon")].filter(Boolean) as string[]).concat(pals.list().filter((p) => p.voice !== "digest").map((p) => p.name)).filter((n, k, all) => all.indexOf(n) === k).slice(0, 3);
  // Each reviewer has a job in the conversation; left to choose, they all agreed with the first (2026-12-02).
  const ROLES: Record<string, string> = {
    mouse: "the one who keeps things moving: pick the item you'd start today",
    donkey: "the honest critic: say what is wrong with that pick, or which item on the list deserves it more, and why",
    dragon: "the one with ambitious plans: argue for the item on the list that would change the most, even if it is bigger",
    fox: "the one who notices patterns: point out two items that are really one problem, or one hiding behind another",
  };
  const role = (n: string) => ROLES[animal(n)] ?? "a friend with an opinion";
  const shown = (n: string) => pals.find(n)?.display ?? n;
  const turns: ReviewTurn[] = [];
  for (const m of members) {
    const before = turns.at(-1);
    const prompt = before ? REVIEW_TURN(sheet.items, shown(before.post.from.name), before.said, role(m)) : REVIEW_OPEN(sheet.items, role(m));
    opts.onSpeaker?.(m);
    const { replies } = await pals.group(REVIEW_ROOM, [m], "📋 the backlog", { name: "haystack", emoji: "🌾", kind: "tool" }, { addressed: [m], prompts: { [m]: prompt }, follow: 0, powers: false });
    const post = replies[0];
    if (!post) continue;
    const { said, asks, dropped } = splitAsks(post.body, known);
    const sent = asks.map((body) => pals.box.post({ from: post.from, board: OUTBOX, to: "haystack", body, refs: [`post:${post.id}`] }));
    const turn = { post, said, asks: sent, dropped };
    turns.push(turn);
    await opts.onTurn?.(turn);
  }
  return { turns, sheet: sheet.doc.topic };
}
