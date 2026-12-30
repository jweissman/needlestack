// The words a command takes (NS-763): its usage lines are the grammar. A word no line shows is refused before the command runs, as an
// unknown flag is (NS-467): an answer to a question nobody asked, with exit 0, is worse than none.

import { nearest } from "../requirements.ts";
import type { Options } from "./kit.ts";
import { pageOf, typedAs, type Command } from "./registry.ts";

/** One place in a synopsis: the words it may be, or any word where it is a NAME. `rest`: it takes all that follow (free text, or ...). */
interface Slot {
  words: string[];
  any: boolean;
  optional: boolean;
  rest: boolean;
}

/** Places that hold free text, which people type with or without quotes. */
const TEXT = /^(TEXT|WORDS|QUESTION|ARGS)$/;

/** The part of a usage line that is typed: up to the two spaces before what it does, without its flags and their values. */
function typed(line: string): string {
  const s = line.split(/\s{2,}/)[0]!.replace(/\[-\]|\[,[^\]]*\]/g, ""); // [-]F and F[,F] are one word
  let out = "";
  for (let at = 0; at < s.length; at++) {
    if (!/^\[-{1,2}[a-z]/.test(s.slice(at))) {
      out += s[at];
      continue;
    }
    // An optional flag, with all that its brackets hold.
    for (let deep = 0; at < s.length; at++) if (s[at] === "[") deep++;
      else if (s[at] === "]" && --deep === 0) break;
    while (s[at + 1] === ".") at++;
  }
  return out.replace(/(^|\s)-{1,2}[a-z][a-z-]*(\s+("[^"]*"|[A-Z][^\s]*|(?:[a-z]+\|)+[a-z]+))?/g, " ");
}

function slotOf(token: string): Slot {
  const rest = token.includes("...");
  const optional = token.startsWith("[");
  const alts = token.replace(/\.\.\./g, "").replace(/^\[+|\]+$/g, "").replace(/"/g, "").trim().split("|").filter(Boolean);
  const any = alts.some((a) => !/^[a-z][a-z-]*$/.test(a));
  return { words: alts.filter((a) => /^[a-z][a-z-]*$/.test(a)), any, optional, rest: rest || alts.some((a) => TEXT.test(a)) };
}

/** Every way to type `c`, read from its usage lines and the words of its report. */
export function waysOf(c: Command): Slot[][] {
  const ways: Slot[][] = [];
  for (const line of c.usage) {
    if (/^\s/.test(line)) continue;
    for (const one of line.split(" · ")) {
      const [name, ...tokens] = typed(one).replace(/\s*\|\s*/g, "|").replace(/\s+\.\.\./g, "...").match(/\[+[^\]]*\]+(?:\.\.\.)?|\S+/g) ?? [];
      if (name === c.name) ways.push(tokens.map(slotOf));
    }
  }
  for (const w of [...Object.keys(c.aspects ?? {}), ...(c.words ?? [])]) ways.push(w.split(" ").map(slotOf));
  if (!ways.length) ways.push([]);
  return ways;
}

const fits = (s: Slot, w: string) => s.any || s.words.includes(w);

/** How many of `words` a way takes before it stops, and whether that is all of them. */
function follow(way: Slot[], words: string[]): number {
  if (!way.length || !words.length) return 0;
  const [s, ...more] = way;
  const skip = s!.optional ? follow(more, words) : 0;
  if (!fits(s!, words[0]!)) return skip;
  return Math.max(skip, 1 + (s!.rest ? Math.max(follow(way, words.slice(1)), follow(more, words.slice(1))) : follow(more, words.slice(1))));
}

/** The refusal for the first word `c` has no place for, with what it does take there; undefined when every word has one. */
export function unknownWord(c: Command, words: string[]): string | undefined {
  // A word with a meaning of its own first is that, and not some NAME: `repo push` is never the task called push.
  const all = waysOf(c);
  const own = all.filter((w) => w[0]?.words.includes(words[0] ?? ""));
  const ways = own.length ? own : all;
  const taken = Math.max(...ways.map((w) => follow(w, words)));
  if (taken >= words.length) return undefined;
  const bad = words[taken]!;
  const before = words.slice(0, taken);
  // What each way that got this far has next.
  const next = new Set<string>();
  for (const way of ways) {
    if (follow(way, before) < before.length) continue;
    for (const s of way.slice(before.length)) {
      for (const w of s.words) next.add(w);
      if (!s.optional) break;
    }
  }
  const known = [...next];
  const near = nearest(bad, known);
  // A condition typed bare (NS-685).
  const asked = /[=<>]/.test(bad) && c.usage.some((l) => l.includes("--where")) ? '\n  a condition is --where "FIELD = VALUE"' : "";
  const said = `hs ${typedAs(c, before)}`;
  return `hs: ${said} does not take "${bad}"${near ? ` (did you mean ${near}?)` : ""}\n  ${known.length ? `it takes: ${known.join(" · ")}` : "it takes no more words"}${asked}\n  hs help ${pageOf(c)} is its page`;
}

/** The words of its own that a command takes right after its name: its verbs, and those of its report (`repo hotspots`). */
export const ownWords = (c: Command): string[] => [...new Set(waysOf(c).flatMap((w) => w[0]?.words ?? []))];

/** What a run is noted as (invocations.ts): the command, the word of its own that was asked and the names of its flags, never what was typed (NS-401). */
export function shapeOf(c: Command, o: Options): { command: string; flags: string } {
  const verb = o.words[1];
  return { command: verb && ownWords(c).includes(verb) ? `${c.name} ${verb}` : c.name, flags: [...new Set([...o.flags, ...o.values.keys()])].filter((f) => f !== "root").sort().join(" ") };
}
