// What a close says of itself (NS-953): what shows that the item is done, and what was left undone. A repository asks for both from the sprint
// `[register] closes_say` names. In a lane they are two trailers of the commit that closes the item, by hand two options of hs set; either way
// they are kept in the item's state cell: `closed (2026-12-25): shown by test/lamp.test.ts › it lights; left: none`.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { dispositionOfReason, dispositionWord, stateOf, stateWords } from "./register-words.ts";
import type { Item, RegisterFacts } from "./register.ts";
import { currentSprint } from "./sprint-file.ts";

export interface CloseNote {
  /** A test, or a command and what it gave: any words. */
  shown?: string;
  /** `none`, or the ids of the items that hold what is left. */
  left?: string;
}

const number = (sprint: string) => Number(/^S-(\d+)$/.exec(sprint.trim())?.[1] ?? NaN);

/** What is wrong with `closes_say`, if anything is. */
export function closesSayProblem(config: HaystackConfig): string | undefined {
  const from = config.register?.closes_say;
  if (from === undefined || (typeof from === "string" && !Number.isNaN(number(from)))) return;
  return `closes_say = ${JSON.stringify(from)} is not a sprint: name the first one it is asked from, as "S-4"`;
}

/** Whether a close must say both now: the running sprint is the one `closes_say` names, or a later one. */
export function closesSay(root: string, config: HaystackConfig): boolean {
  const from = config.register?.closes_say;
  if (from === undefined) return false;
  const wrong = closesSayProblem(config);
  if (wrong) throw new Error(`.haystack [register] ${wrong}`);
  const running = currentSprint(root, config);
  return !!running && number(running.id) >= number(from);
}

/** The two trailers in a commit's message, whatever their case; an indented line goes on with the one before it, as git folds them. */
export function trailers(message: string): CloseNote {
  const note = { shown: "", left: "" };
  let last: keyof typeof note | undefined;
  for (const line of message.split("\n")) {
    const m = /^(shown-by|left):\s*(.*)$/i.exec(line);
    if (m) note[(last = m[1]!.toLowerCase() === "left" ? "left" : "shown")] = m[2]!.trim();
    else if (last && /^\s+\S/.test(line)) note[last] = `${note[last]} ${line.trim()}`.trim();
    else last = undefined;
  }
  return { ...(note.shown ? { shown: note.shown } : {}), ...(note.left ? { left: note.left } : {}) };
}

/** What `left` says: the words between commas (and "and"), or none. */
const named = (left: string) => (/^none\.?$/i.test(left.trim()) ? [] : left.split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s+/).filter(Boolean));

/** What is wrong with `left` for this item: a name the register does not have, or the item itself. A register not wholly read says nothing is absent. */
export function leftProblem(id: string, left: string, facts: Pick<RegisterFacts, "items" | "partial">): string | undefined {
  const ids = named(left);
  if (ids.includes(id)) return `${id} cannot be left to itself: name the item that has what is left`;
  const unknown = facts.partial.length ? [] : ids.filter((x) => !facts.items.some((i) => i.id === x));
  return !unknown.length ? undefined : `no such item: ${unknown.join(", ")}; file what is left first (hs register add), then name its id, or say none`;
}

/** The note as the state cell keeps it, after a reason of its own when there is one; undefined where nothing was said. */
export function noteText(note: CloseNote, reason?: string): string | undefined {
  const left = note.left && (named(note.left).length ? note.left : "none");
  return [reason, note.shown && `shown by ${note.shown}`, left && `left: ${left}`].filter(Boolean).join("; ") || undefined;
}

/** Whether a state cell says both. A question closed by a decision has the decision's record to show for it (hs decide --settles). */
export const saysBoth = (cell: string): boolean => /\bshown by \S.*; left: \S/.test(cell) || /\): settled by \S/.test(cell);

/** Whether this change closes the item as delivered work: it was not closed, and is not said to be a duplicate, superseded or a wontfix. */
function closesAsDelivered(config: HaystackConfig, item: Pick<Item, "state"> | undefined, state: string | undefined, reason?: string): boolean {
  if (!state || !item || item.state === "closed" || stateOf(state, stateWords(config.register)) !== "closed") return false;
  const word = dispositionWord(state);
  return (!word || word === "delivered") && !(reason && dispositionOfReason(reason));
}

/** Why this change of state is refused for what it says, or does not say, of a close; undefined where it is not. For hs set and the register-set capability. */
export function closeProblem(root: string, config: HaystackConfig, facts: Pick<RegisterFacts, "items" | "partial">, change: { id: string; state?: string; reason?: string }, note: CloseNote): string | undefined {
  const { id, state, reason } = change;
  if ((note.shown !== undefined || note.left !== undefined) && stateOf(state ?? "", stateWords(config.register)) !== "closed") return "--shown and --left say what a close rests on: give them with --state closed";
  const wrong = note.left && leftProblem(id, note.left, facts);
  if (wrong) return `--left ${note.left}: ${wrong}`;
  const asked = !(note.shown && note.left) && closesAsDelivered(config, facts.items.find((i) => i.id === id), state, reason) && closesSay(root, config);
  return !asked ? undefined : `${id}: a close here says what shows it and what was left: --shown "a test, or a command and what it gave" --left none (or the id of the item that has the rest)`;
}
