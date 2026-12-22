// Which commands are really run, and by which hs (NS-401): one line for each, in this clone only, so what goes native next is
// chosen by counts. crates/hsr/src/invocations.rs writes the same line for what the native front door answers itself.
//
// A line holds the shape of the command and never what was typed: its name, the verb its usage teaches, and the names of its flags.
// `HAYSTACK_TELEMETRY=off` and --pure write none, and neither does a repository where hs keeps no state yet.

import { appendFileSync, existsSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Options } from "./commands/kit.ts";
import { takesWord, type Command } from "./commands/registry.ts";
import { commonDirOf } from "./gitmemo.ts";
import { isPure } from "./state.ts";

export const INVOCATIONS = "invocations.ndjson";
/** The log before this one: at most two of MOST bytes are kept, some 30,000 commands each. */
export const EARLIER = "invocations-earlier.ndjson";
const MOST = 4_000_000;

export function shapeOf(c: Command, o: Options): { command: string; flags: string } {
  const verb = o.words[1];
  const taught = verb && /^[a-z][a-z-]*$/.test(verb) && takesWord(c, verb);
  return { command: taught ? `${c.name} ${verb}` : c.name, flags: [...new Set([...o.flags, ...o.values.keys()])].filter((f) => f !== "root").sort().join(" ") };
}

/** Keeps the line; never fails a command, and never makes the directory. */
export function noteInvocation(root: string, shape: { command: string; flags: string }, ms: number, code: number, most = MOST): void {
  if (process.env.HAYSTACK_TELEMETRY === "off" || isPure()) return;
  try {
    const dir = join(commonDirOf(root) ?? "", "haystack");
    if (!commonDirOf(root) || !existsSync(dir)) return;
    const file = join(dir, INVOCATIONS);
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > most) renameSync(file, join(dir, EARLIER));
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...shape, answered: "typescript", ms: Math.round(ms), code })}\n`);
  } catch {}
}
