// What was changed in a repository while a command ran in it (NS-1023). An adopter's builders found that half of a week's false reds were files edited under a
// running suite. Asked only when a run has failed, so that a pass costs nothing.

import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { gitLater } from "./git.ts";

/** When the file or link was last written, renamed or put back; undefined where there is none. */
const touched = (path: string): number | undefined => {
  const at = lstatSync(path, { throwIfNoEntry: false });
  return at && Math.max(at.mtimeMs, at.ctimeMs); // a file moved into place keeps the time it was written
};

/** Linux stamps a file by a clock that moves once in a tick, of 10 ms at the most: what is written as a run starts bears a time from before it (NS-1061). */
const TICK = 10;

/** A file that is gone went when the nearest folder left was last changed, or before it. */
const goneAt = (root: string, path: string): number => {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const at = lstatSync(join(root, dir), { throwIfNoEntry: false });
    if (at || dir === ".") return at?.mtimeMs ?? 0;
  }
};

/**
 * The files git has here, and those it would, that were changed after BEGAN: edited, edited and put back, moved in, or gone. The run may have written some itself, which cannot be
 * told from here; nor can an edit in the last tick before it. A list where git cannot say is empty.
 */
export async function editedSince(root: string, began: number): Promise<string[]> {
  const [had, unstaged] = await Promise.all([gitLater(root, "ls-files", "-z"), gitLater(root, "ls-files", "-z", "--others", "--exclude-standard")]);
  const names = [...new Set(`${had ?? ""}${unstaged ?? ""}`.split("\0").filter(Boolean))];
  return names.filter((f) => (touched(join(root, f)) ?? goneAt(root, f)) > began - TICK).sort();
}

/** What is said of them beside a failure: the first few, and what to do. Nothing where none changed. */
export function editedWords(files: readonly string[], most = 3): string[] {
  if (!files.length) return [];
  const more = files.length - most;
  return [`changed while it ran: ${files.slice(0, most).join(", ")}${more > 0 ? ` and ${more} more` : ""}`, "  so it may be no fault of the code: run it again with nothing edited meanwhile"];
}
