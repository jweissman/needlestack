// NS-500: commands that moved under another (docs/design/2026-12-11-command-audit.md §4). The old top-level name stays
// runnable as a hidden alias for one release; the new home dispatches to the same command, so flags, output and exit
// code are the same either way. A move names the host command, the word after it (or a flag), and the command it runs.

import type { Options } from "./kit.ts";
import type { Call, Command, Registry } from "./registry.ts";

export interface Move {
  host: string;
  /** The word after the host (`stats news`), or, with `flag`, nothing: the host's flag selects the command (`ratchets --baselines`). */
  word?: string;
  flag?: string;
  /** The command whose logic runs. */
  target: string;
}

export const MOVES: Move[] = [
  // NS-764: hs health became hs readiness, and both of its old names still run it.
  ...["news", "attention", "readiness", "health", "doctor"].map((t) => ({ host: "stats", word: t, target: t === "health" ? "readiness" : t })),
  ...["kanban", "punchlist", "streams", "epics", "tidy", "burnzone"].map((t) => ({ host: "register", word: t, target: t })),
  ...["initiatives"].map((t) => ({ host: "sprint", word: t, target: t })),
  { host: "ratchet", flag: "trend", target: "trend" },
  { host: "ratchets", flag: "baselines", target: "baselines" },
  // `adopt provider` already means something else (the adoption plan), so `provider` stays where it is.
  ...["shadow", "offboard"].map((t) => ({ host: "adopt", word: t, target: t })),
];

/** The move these words ask for, if any: the host's own subcommands win (none of the moves collides with one). */
export function moveOf(host: string, o: Options): Move | undefined {
  return MOVES.find((m) => m.host === host && (m.word ? o.words[1] === m.word : m.flag !== undefined && o.flags.has(m.flag)));
}

/** The call as the target command would have received it typed by its old name. */
export function movedCall(call: Call, m: Move): Call {
  const o = call.o;
  const words = m.word ? [m.target, ...o.words.slice(2)] : [m.target, ...o.words.slice(1)];
  const flags = new Set(o.flags);
  if (m.flag) flags.delete(m.flag);
  const [subject, action, name] = words;
  return { ...call, o: { ...o, words, flags }, subject: subject!, action, name };
}

export function moveTarget(r: Registry, m: Move): Command {
  const c = r.find(m.target);
  if (!c) throw new Error(`move ${m.host} ${m.word ?? `--${m.flag}`}: no command ${m.target}`);
  return c;
}
