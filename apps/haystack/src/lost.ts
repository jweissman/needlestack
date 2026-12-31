// NS-390: a path that was committed and is gone is lost, not new.
import { existsSync, readFileSync } from "node:fs";
import { gitText } from "./git.ts";

/** The short sha of the last commit that held `path`, when it is not on disk now; undefined if it never was committed (or no git). */
export function lostAt(root: string, path: string): string | undefined {
  if (existsSync(`${root}/${path}`)) return undefined;
  return gitText(root, "log", "-1", "--diff-filter=AM", "--format=%h", "--", path) || undefined;
}

/** What a baseline file holds. One that is not JSON (a merge conflict, a cut) stops the check by its name: nothing can be judged against it. */
export function baselineIn<T>(root: string, file: string): T {
  const text = readFileSync(`${root}/${file}`, "utf8");
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new Error(`${file}: the baseline is not JSON (${(e as Error).message}); see what changed it (git log -p -- ${file}), or restore it (git checkout HEAD -- ${file})`);
  }
}
