// NS-845: what every --json answer says in the same place, whichever command gave it (docs/design/2026-12-24-one-envelope-and-widgets.md). One reserved
// key, `hs`, is put in front of the answer's own keys; an answer that was an array is under `rows`. The answer is not parsed again to do it.

import { forgetBetween } from "./stays.ts";

export interface Envelope {
  /** What to type after `hs` to see it again, without --json. */
  report: string;
  /** What it is of, most general first: the repository, then what a command adds. */
  about: string[];
  at: { revision: string | null };
  /** The answer in one sentence. */
  says?: string;
  /** Only from a report that judges, in its own words: an exit code of 0 may also be a report that looked at nothing. */
  verdict?: "holds" | "fails" | "unknown";
  /** What could not be read, so that the answer leaves it out. */
  gaps?: string[];
  next?: { command: string; why?: string }[];
}

type Told = Pick<Envelope, "says" | "verdict" | "next"> & { about?: string[] };
let told: Told = {};
forgetBetween(() => void (told = {}));
/** A command says here what only it knows, before it prints. */
export const tell = (t: Told) => void (told = { ...told, ...t });
/** What was told, once: the next answer of this process starts with nothing. */
export function takeTold(): Told {
  const t = told;
  told = {};
  return t;
}

/** `answer`, one JSON document as a command prints it, with the envelope in it. Anything but an object or an array is left as it is. Pure. */
export function enveloped(answer: string, e: Envelope): string {
  const text = answer.trim();
  const pretty = /^[{[]\n|^(?:\{\}|\[\])$/.test(text);
  const [nl, pad, sep] = pretty ? ["\n", "  ", ": "] : ["", "", ":"];
  const key = `{${nl}${pad}"hs"${sep}${pretty ? JSON.stringify(e, null, 2).replaceAll("\n", "\n  ") : JSON.stringify(e)}`;
  if (text.startsWith("[")) return `${key},${nl}${pad}"rows"${sep}${pretty ? text.replaceAll("\n", "\n  ") : text}${nl}}`;
  if (!text.startsWith("{")) return answer;
  return text === "{}" ? `${key}${nl}}` : `${key},${text.slice(1)}`;
}
