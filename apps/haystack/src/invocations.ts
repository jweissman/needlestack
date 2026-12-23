// Which commands are really run, and by which hs (NS-401): one line for each, in this clone only, so what goes native next is
// chosen by counts. crates/hsr/src/invocations.rs writes the same line for what the native front door answers itself.
//
// A line holds the shape of the command and never what was typed: its name, the verb its usage teaches, and the names of its flags.
// `HAYSTACK_TELEMETRY=off` and --pure write none, and neither does a repository where hs keeps no state yet.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Options } from "./commands/kit.ts";
import { takesWord, type Command } from "./commands/registry.ts";
import { commonDirOf } from "./gitmemo.ts";
import { isPure } from "./state.ts";

export const INVOCATIONS = "invocations.ndjson";
/** The log before this one: at most two of MOST bytes are kept, some 30,000 commands each. */
export const EARLIER = "invocations-earlier.ndjson";
const MOST = 4_000_000;
/** A file for each command running now, by its process: one that hung or was killed leaves it behind (NS-746). */
export const RUNNING = "running";

/** Where hs keeps this clone's state, or undefined where nothing may be noted. */
function stateHere(root: string): string | undefined {
  if (process.env.HAYSTACK_TELEMETRY === "off" || isPure()) return undefined;
  const common = commonDirOf(root);
  const dir = common && join(common, "haystack");
  return dir && existsSync(dir) ? dir : undefined;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
};

/** Notes that this command runs; and gives a line, with no time and no exit code, to each one before it whose process is gone. */
export function noteStart(root: string, shape: { command: string; flags: string }): void {
  try {
    const dir = stateHere(root);
    if (!dir) return;
    const running = join(dir, RUNNING);
    mkdirSync(running, { recursive: true });
    for (const name of readdirSync(running)) {
      const pid = Number(name);
      if (!pid || (pid !== process.pid && alive(pid))) continue;
      const file = join(running, name);
      const line = readFileSync(file, "utf8");
      unlinkSync(file); // whoever removes it writes the line: another command may be looking too
      if (line.endsWith("\n")) appendFileSync(join(dir, INVOCATIONS), line);
    }
    writeFileSync(join(running, String(process.pid)), `${JSON.stringify({ at: new Date().toISOString(), ...shape, answered: "typescript", ms: null, code: null })}\n`);
  } catch {}
}

export function shapeOf(c: Command, o: Options): { command: string; flags: string } {
  const verb = o.words[1];
  const taught = verb && /^[a-z][a-z-]*$/.test(verb) && takesWord(c, verb);
  return { command: taught ? `${c.name} ${verb}` : c.name, flags: [...new Set([...o.flags, ...o.values.keys()])].filter((f) => f !== "root").sort().join(" ") };
}

/** Keeps the line; never fails a command, and never makes the directory. */
export function noteInvocation(root: string, shape: { command: string; flags: string }, ms: number, code: number, most = MOST): void {
  try {
    const dir = stateHere(root);
    if (!dir) return;
    try {
      unlinkSync(join(dir, RUNNING, String(process.pid)));
    } catch {} // it began before hs kept state here
    const file = join(dir, INVOCATIONS);
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > most) renameSync(file, join(dir, EARLIER));
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...shape, answered: "typescript", ms: Math.round(ms), code })}\n`);
  } catch {}
}
