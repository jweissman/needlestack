// NS-374: a command that makes worktrees or runs checks says so before it starts: one dim line on stderr (stdout, and
// so --json, is untouched), with how long the last such run took when this clone has timed one. The timings are
// local state (<git-dir>/haystack/durations.json), per clone, never committed.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { localState } from "./state.ts";
import { colourOn, paint } from "./style.ts";

const path = (root: string) => localState(root, "durations.json");

function read(root: string): Record<string, number> {
  try {
    return existsSync(path(root)) ? (JSON.parse(readFileSync(path(root), "utf8")) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export const secs = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : ms < 120_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);

/** The line itself: what the command will create and run, and the last run's time when known. */
export function announcement(what: string, lastMs?: number): string {
  return `hs: ${what}${lastMs !== undefined ? `; the last run took ${secs(lastMs)}` : ""}`;
}

/** Prints the line to stderr and returns the function to call when the run ends, which records how long it took under `key`. */
export function announce(root: string, key: string, what: string): () => void {
  const started = performance.now();
  const last = read(root)[key];
  const line = announcement(what, typeof last === "number" ? last : undefined);
  console.error(colourOn(process.stderr) ? paint("aside", line) : line);
  return () => {
    try {
      const all = read(root);
      all[key] = Math.round(performance.now() - started);
      mkdirSync(dirname(path(root)), { recursive: true });
      writeFileSync(path(root), `${JSON.stringify(all)}\n`);
    } catch {
      // a timing that cannot be kept is not worth failing a command for
    }
  };
}
