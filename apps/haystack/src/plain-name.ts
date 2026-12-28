import { lstatSync } from "node:fs";
import { join } from "node:path";

/**
 * What a scan for files finds of a pattern that is a plain name: that file, or nothing. Starting a scan for each name of a long list was half the
 * time of judging a boundary. Undefined where only a scan can say: a pattern, a folder, a link, or a name below a file.
 */
export function plainName(cwd: string, pattern: string): string[] | undefined {
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(pattern) || /(^|\/)\.\.?(\/|$)/.test(pattern)) return undefined;
  try {
    const st = lstatSync(join(cwd, pattern), { throwIfNoEntry: false });
    return !st ? [] : st.isFile() ? [pattern] : undefined;
  } catch {
    return undefined;
  }
}

/** The files a pattern matches below `cwd`. */
export const filesOf = (cwd: string, pattern: string): Iterable<string> => plainName(cwd, pattern) ?? new Bun.Glob(pattern).scanSync({ cwd, onlyFiles: true });
