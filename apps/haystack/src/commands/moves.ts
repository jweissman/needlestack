// NS-500: commands that moved under another (docs/design/2026-12-11-command-audit.md §4). The old top-level name stays
// runnable as a hidden alias, until it is dropped (gone, NS-1016); the new home dispatches to the same command, so flags, output and exit
// code are the same either way. A move names the host command, the word after it (or a flag), and the command it runs.

import type { Options } from "./kit.ts";
import type { Call, Command, Registry } from "./registry.ts";

export interface Move {
  host: string;
  /** The word after the host (`stats news`), or, with `flag`, nothing: the host's flag selects the command (`ratchets --baselines`). */
  word?: string;
  flag?: string;
  /** Any word at all: `pins NAME` is the one pin, as `pins` alone is them all. */
  any?: true;
  /** The word or flag stays in the call: it means the same to the command that runs. */
  keep?: true;
  /** The command whose logic runs. */
  target: string;
}

export const MOVES: Move[] = [
  // NS-764: hs health became hs readiness, and both of its old names still run it.
  ...["news", "attention", "readiness", "health", "doctor"].map((t) => ({ host: "stats", word: t, target: t === "health" ? "readiness" : t })),
  ...["kanban", "punchlist", "streams", "epics", "tidy"].map((t) => ({ host: "register", word: t, target: t })),
  ...["initiatives"].map((t) => ({ host: "sprint", word: t, target: t })),
  ...["ratchet", "ratchets", "measure"].map((host) => ({ host, flag: "trend", target: "trend" })),
  { host: "ratchets", flag: "baselines", target: "baselines" },
  // NS-839: one letter told a name from its plural, and the wrong one ran the suite. The plural takes the name now.
  ...(["pin", "ratchet"] as const).flatMap((t): Move[] => [{ host: `${t}s`, any: true, target: t }, { host: `${t}s`, flag: "grep", keep: true, target: t }]),
  { host: "register", word: "paths", target: "guru" },
  { host: "notes", word: "handoffs", target: "handoffs" },
  { host: "lane", word: "ids", keep: true, target: "lease" },
  ...["areas", "authorship"].map((word): Move => ({ host: "repo", word, keep: true, target: "recon" })),
  { host: "capabilities", word: "profile", target: "profile" },
  // `adopt provider` already means something else (the adoption plan), so `provider` stays where it is.
  ...["shadow", "offboard"].map((t) => ({ host: "adopt", word: t, target: t })),
];

/** The move these words ask for, if any: the host's own subcommands win (none of the moves collides with one). */
export function moveOf(host: string, o: Options): Move | undefined {
  return MOVES.find((m) => m.host === host && (m.word ? o.words[1] === m.word : m.any ? o.words.length > 1 : m.flag !== undefined && (o.flags.has(m.flag) || o.values.has(m.flag))));
}

/** The call as the target command would have received it typed by its old name. */
export function movedCall(call: Call, m: Move): Call {
  const o = call.o;
  const words = m.word && !m.keep ? [m.target, ...o.words.slice(2)] : [m.target, ...o.words.slice(1)];
  const flags = new Set(o.flags);
  if (m.flag && !m.keep) flags.delete(m.flag);
  const [subject, action, name] = words;
  return { ...call, o: { ...o, words, flags }, subject: subject!, action, name };
}

/** Where an old name lives now, as it is typed; undefined for a name that is not old. */
export function nowOf(c: Command): string | undefined {
  if (!c.hidden) return undefined;
  const m = MOVES.find((x) => x.target === c.name);
  return c.now ?? (m && `${m.host} ${m.word ?? `--${m.flag}`}`);
}

export function moveTarget(r: Registry, m: Move): Command {
  const c = r.find(m.target);
  if (!c) throw new Error(`move ${m.host} ${m.word ?? `--${m.flag}`}: no command ${m.target}`);
  return c;
}
