// What our own nouns mean, in a few words each (NS-864): a report that uses one and does not say what it is ends with
// one line that does. A plain word needs no gloss, so prefer one; hs help WORD and hs explain WORD have the long form.

export const GLOSS: Record<string, string> = {
  baseline: "the number a ratchet may not fall behind",
  boundary: "which parts of the code may import which",
  capability: "one thing the product can do",
  census: "the ids there have been, so that a lost one is noticed",
  epic: "a large item that others belong to",
  gate: "the checks that must pass before a change lands or ships",
  held: "set aside on purpose, with a reason",
  initiative: "a number to move a little each sprint",
  lane: "one change, in a folder and a branch of its own",
  pin: "a claim tied to the test that proves it",
  provider: "the repository's own program that gives hs its items or checks",
  ratchet: "a number that may only get better",
  receipt: "the record of one run",
  slot: "a turn to run something heavy",
  stream: "a line of work that a sprint draws from",
  trunk: "the branch that changes land on",
};

/** Words that say as much on a page of their own: hs sprint has "held on purpose; not counted". */
const SAID: Record<string, string> = { held: "on purpose" };
const PLURAL: Record<string, string> = { boundaries: "boundary", capabilities: "capability", ...Object.fromEntries(Object.keys(GLOSS).filter((w) => !w.endsWith("y") && w !== "held").map((w) => [`${w}s`, w])) };
const WORD = new RegExp(`(?<![\\w/:.@#-])(${[...Object.keys(GLOSS), ...Object.keys(PLURAL)].sort((a, b) => b.length - a.length).join("|")})(?![\\w/:.-]\\w| \\()`, "g");
/** What is not ours to explain: a command to type, a title or an id that the repository gave, a name in quotes. */
const THEIRS = /(?<![\w./-])hs [^;,()·"`→\n]*|\b[A-Z][A-Z0-9]*-\d+\b[^·\n]*|"[^"\n]*"|`[^`\n]*`/g;

/** The nouns of ours that this text uses and does not explain, in the order it uses them. One before a bracket is explained there. */
export function unexplained(text: string): string[] {
  const used = [...text.replace(THEIRS, " ").matchAll(WORD)].map((m) => PLURAL[m[1]!] ?? m[1]!);
  return [...new Set(used)].filter((w) => !text.includes(GLOSS[w]!) && !(SAID[w] && text.includes(SAID[w])));
}
