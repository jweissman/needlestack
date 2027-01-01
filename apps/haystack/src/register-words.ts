// The words a register is written in: which of the four states a word means, why a closed item is closed, and how near two words are.

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";

/**
 * Words repositories already use for the four states. A register keeps its own words ("fixed (2026-11-20)",
 * "wontfix", "in progress"); Haystack reads them as one of the four and shows them as written. `[register] states`
 * may add words: `states = { closed = ["shipped"], held = ["parked"] }`. A plain list (the older form) names states
 * that are allowed as they are.
 */
export const STATE_WORDS: Record<string, string[]> = {
  open: ["open", "new", "todo", "to do", "triage", "backlog", "reopened", "ready", "wanted", "proposed"],
  active: ["active", "in progress", "in-progress", "doing", "wip", "started", "review", "in review"],
  held: ["held", "blocked", "on hold", "parked", "deferred", "later", "waiting", "paused", "someday"],
  closed: ["closed", "fixed", "done", "resolved", "shipped", "merged", "wontfix", "won't fix", "wont fix", "won't do", "wont do", "not planned", "rejected", "declined", "duplicate", "invalid", "obsolete", "cancelled", "canceled", "met", "released", "migrated", "moved", "superseded"],
};

/** The repository's own words for each state, from [register] states plus the common ones. */
export function stateWords(config: RegisterConfig = {}): Record<string, string[]> {
  const words: Record<string, string[]> = Object.fromEntries(Object.entries(STATE_WORDS).map(([k, v]) => [k, [...v]]));
  const declared = config.states;
  if (Array.isArray(declared)) {
    // The older form: each listed state is allowed as written; one that is not a known word is its own state.
    for (const s of declared) if (!stateOf(s, words)) (words[s] ??= []).push(s);
  } else if (declared) {
    // The repository's words come first: the first word for a state is the one Haystack writes (register-plan.ts `wordFor`).
    for (const [state, list] of Object.entries(declared)) words[state] = [...list.map((w) => w.toLowerCase()), ...(words[state] ?? []).filter((w) => !list.includes(w))];
  }
  return words;
}

/** A closure disposition a word names ("won't fix" → wontfix), or undefined. */
export function dispositionWord(word: string): string | undefined {
  const w = word.trim().toLowerCase();
  if (w === "delivered" || w === "duplicate" || w === "wontfix" || w === "superseded") return w;
  if (["won't fix", "wont fix", "won't do", "wont do", "not planned", "rejected", "declined", "invalid", "obsolete", "cancelled", "canceled"].includes(w)) return "wontfix";
  return undefined;
}

/**
 * What a reason or narrative says about how an item closed, only when it opens with it: "duplicate of NS-12",
 * "wontfix: not our bug", "superseded by NS-9". `of` is the item it names, for duplicates and supersessions.
 */
export function dispositionOfReason(text: string): { disposition: string; of?: string } | undefined {
  const t = text.trim().toLowerCase();
  const named = /^(duplicate of|superseded by)\s+([^\s,;:]+)/.exec(t);
  if (named) return { disposition: named[1] === "duplicate of" ? "duplicate" : "superseded", of: named[2]!.replace(/\.$/, "") };
  if (/^(wontfix|won't fix|wont fix)(?![\w'])/.test(t)) return { disposition: "wontfix" };
  return undefined;
}

/**
 * Refuses a closure that contradicts itself (NS-426): a duplicate of itself, or a duplicate/wontfix/superseded reason
 * on an item that is not being closed. Pure; nothing is written.
 */
export function checkClosure(id: string, state: string, reason: string | undefined, words: Record<string, string[]> = stateWords()): void {
  const said = reason ? dispositionOfReason(reason) : undefined;
  if (!said) return;
  if (said.of && said.of.toLowerCase() === id.toLowerCase()) throw new Error(`${id} cannot be ${said.disposition === "duplicate" ? "a duplicate of" : "superseded by"} itself: name the other item (--duplicate-of ID)`);
  if (stateOf(state, words) !== "closed") throw new Error(`${id}: "${reason}" says why an item is closed, but the state is ${state}: close it (--state closed), or leave the reason out`);
}

/** Which state a word means ("fixed" → closed), or undefined when nobody said. */
export function stateOf(word: string, words: Record<string, string[]>): string | undefined {
  const w = word.trim().toLowerCase();
  for (const [state, list] of Object.entries(words)) if (state === w || list.includes(w)) return state;
  return undefined;
}

/**
 * The state at the front of a narrative status cell. Existing registers often keep evidence and history in the same
 * cell: `open (2026-12-03): acceptance: …`, `fixed: proved by …`, or `open · progress: …`. Bronze stays whole;
 * silver takes the leading word only when punctuation makes the boundary unambiguous.
 */
export function leadingState(text: string, words: Record<string, string[]>): { state: string; said: string } | undefined {
  const normalized = text.trim().toLowerCase().replace(/^[*_]+/, "");
  const candidates = candidatesOf(words);
  for (const candidate of candidates) {
    if (normalized === candidate.said) return candidate;
    if (!normalized.startsWith(candidate.said)) continue;
    const rest = normalized.slice(candidate.said.length);
    // Markdown emphasis may close after the word. Mere whitespace does not count: `open risk` is still an unknown
    // repository word rather than silently becoming open.
    if (/^[*_]*\s*(?:\(|:|·|—|–)/.test(rest)) return candidate;
  }
  return undefined;
}

// The words, longest first, once per vocabulary rather than once per cell (NS-325).
const CANDIDATES = new WeakMap<Record<string, string[]>, { state: string; said: string }[]>();

function candidatesOf(words: Record<string, string[]>) {
  let c = CANDIDATES.get(words);
  if (!c) CANDIDATES.set(words, (c = Object.entries(words).flatMap(([state, list]) => [state, ...list].map((said) => ({ state, said }))).sort((a, b) => b.said.length - a.said.length)));
  return c;
}

/** The words a Priority or a Severity column uses for P0 to P3 (NS-1162); crates/hsr/src/register.rs `priority` has the same. */
const PRIORITY_WORDS = [["critical", "blocker", "urgent", "highest", "s0"], ["high", "major", "s1"], ["medium", "moderate", "normal", "minor", "s2"], ["low", "trivial", "lowest", "s3"]];

/** The priority a word means, or undefined where it says none that is known. */
export function priorityOf(word: string | undefined): string | undefined {
  const w = word?.trim().toLowerCase();
  const n = w ? PRIORITY_WORDS.findIndex((list) => list.includes(w)) : -1;
  return n < 0 ? undefined : `P${n}`;
}

/** A priority in the words of the column it goes into, by what its other cells say: P1, High, S1 or major. */
export function priorityCell(pri: string, cells: readonly string[], severity: boolean): string {
  const same = cells.find((c) => priorityOf(c) === pri);
  if (same) return same.trim();
  const sample = cells.find((c) => priorityOf(c)) ?? (severity ? "Critical" : undefined);
  if (!sample) return pri;
  const word = /^s\d$/i.test(sample.trim()) ? pri.replace("P", "S") : ["Critical", "High", "Medium", "Low"][Number(pri[1])]!;
  return /^[a-z]/.test(sample.trim()) ? word.toLowerCase() : word;
}

/** Edit distance, for near misses ("opne", "stauts"). */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/**
 * Whether two words are within `max` edits: the length difference bounds the distance from below, so a long cell
 * (a register whose state column holds a paragraph) costs nothing to rule out (NS-320: 18 s of a cold stats on Kyrie).
 */
export const within = (a: string, b: string, max: number): boolean => Math.abs(a.length - b.length) <= max && distance(a, b) <= max;

/** The states this register can hold: the four, plus any the older list form declared. */
export const statesOf = (config: RegisterConfig = {}) => Object.keys(stateWords(config));

export const DEFAULT_KINDS = ["initiative", "defect", "requirement", "direction", "support", "feature", "debt"];

/** What a checklist line is when no tag says (NS-1105): something wanted, or the nearest of the repository's own kinds. */
export const checklistKind = (kinds: string[]) => ["feature", "requirement", "defect"].find((k) => kinds.includes(k)) ?? kinds.find((k) => k !== "initiative") ?? "feature";

/** The kind a checklist line's tag says, when it says one: a kind by its name, and #bug as the defect it is. */
export const kindOfTag = (tag: string, kinds: string[]) => (kinds.includes(tag) ? tag : tag === "bug" && kinds.includes("defect") ? "defect" : undefined);
