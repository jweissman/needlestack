// What was changed in a repository while a command ran in it (NS-1023). An adopter's builders found that half of a week's false reds were files edited under a
// running suite. Asked only when a run has failed, so that a pass costs nothing.

import { lstatSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitLater } from "./git.ts";

/** When the file or link was last written, renamed or put back; undefined where there is none. */
const touched = (path: string): number | undefined => {
  const at = lstatSync(path, { throwIfNoEntry: false });
  return at && Math.max(at.mtimeMs, at.ctimeMs); // a file moved into place keeps the time it was written
};

/**
 * When a run starts, by the clock that stamps files. Linux's moves once in a tick, so what is written just after the start would bear a time from before it; a
 * flat allowance names what was written just before (NS-1061). So the start is held until a file written now bears a later time: a tick at the most.
 */
export async function startOfRun(stamp = stampNow): Promise<number> {
  const began = Date.now();
  while (stamp() <= began && Date.now() - began < 50) await Bun.sleep(1);
  return began;
}

/** The time a file written now is given; Infinity where none can be written, so that no run waits for it. */
function stampNow(): number {
  const file = join(tmpdir(), `hs-start-${process.pid}`);
  try {
    writeFileSync(file, "");
    return lstatSync(file).mtimeMs;
  } catch {
    return Infinity;
  } finally {
    rmSync(file, { force: true });
  }
}

/** A file that is gone went when the nearest folder left was last changed, or before it. */
const goneAt = (root: string, path: string): number => {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const at = lstatSync(join(root, dir), { throwIfNoEntry: false });
    if (at || dir === ".") return at?.mtimeMs ?? 0;
  }
};

/**
 * The files git has here, and those it would, that were changed after BEGAN: edited, edited and put back, moved in, or gone. The run may have written some itself, which cannot be
 * told from here. A list where git cannot say is empty.
 */
export async function editedSince(root: string, began: number): Promise<string[]> {
  const [had, unstaged] = await Promise.all([gitLater(root, "ls-files", "-z"), gitLater(root, "ls-files", "-z", "--others", "--exclude-standard")]);
  const names = [...new Set(`${had ?? ""}${unstaged ?? ""}`.split("\0").filter(Boolean))];
  return names.filter((f) => (touched(join(root, f)) ?? goneAt(root, f)) > began).sort();
}

/** What is said of them beside a failure: the first few, and what to do. Nothing where none changed. */
export function editedWords(files: readonly string[], most = 3): string[] {
  if (!files.length) return [];
  const more = files.length - most;
  return [`changed while it ran: ${files.slice(0, most).join(", ")}${more > 0 ? ` and ${more} more` : ""}`, "  so it may be no fault of the code: run it again with nothing edited meanwhile"];
}
