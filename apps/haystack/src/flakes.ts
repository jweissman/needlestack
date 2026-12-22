// NS-656: tests that fail in the whole suite and pass alone. A landing runs the suite on a busy machine, and a test about time can fail there for
// nothing the batch did. The task that ran the suite may name another that runs one file (`[support.test] alone = "test_file"`); a landing then
// gives each failed file one run of its own. What passes is recorded as a flake with the machine's load, never silently.
import { cpus, loadavg } from "node:os";
import { join } from "node:path";

export interface Flake {
  /** The support task whose run it failed in. */
  task: string;
  file: string;
  test: string;
  /** The machine's one-minute load per core when the suite ended. */
  load: number;
}

/** A gate run that may retry (a landing's): the files its batch changed, which are never excused, and the flakes found so far. */
export interface Excuses {
  changed: ReadonlySet<string>;
  found: Flake[];
  /** The files whose tests failed, by task, where the run named them all (NS-682). */
  failed?: Map<string, string[]>;
  /** Judge a task by these files alone, each run by itself: whether trunk fails what a lane failed needs no more (NS-682). */
  only?: Map<string, string[]>;
}

/** More failed files than this is a broken batch or a broken machine, not a flake. */
export const MOST_FILES = 3;

export const loadNow = (): number => +(loadavg()[0]! / Math.max(1, cpus().length)).toFixed(2);

const HEADER = /^(\S+\.(?:test|spec)\.[cm]?[jt]sx?):\s*$/;

/**
 * The tests a bun run says failed, each with its file; or undefined when they cannot all be told: a failure under no file's header, an error outside
 * any test, or a count that is not the run's own (`N fail`). Pure.
 */
export function failedTests(output: string): { file: string; test: string }[] | undefined {
  const failed: { file: string; test: string }[] = [];
  let file: string | undefined;
  let count: number | undefined;
  for (const line of output.split("\n")) {
    const header = HEADER.exec(line)?.[1];
    if (header) file = header;
    const test = /^\(fail\) (.+?)(?: \[[\d.]+m?s\])?\s*$/.exec(line)?.[1];
    if (test) {
      if (!file) return undefined;
      failed.push({ file, test });
    }
    if (/^\s*[1-9]\d* errors?\s*$/.test(line)) return undefined;
    count = Number(/^\s*(\d+) fail\s*$/.exec(line)?.[1] ?? count);
  }
  return failed.length && failed.length === count ? failed : undefined;
}

/** The failed tests as flakes when every one of their files passes a run of its own; undefined when the failure stands. */
export async function passAlone(root: string, task: string, output: string, excuses: Excuses, runFile: (file: string) => Promise<boolean>): Promise<Flake[] | undefined> {
  const failed = failedTests(output);
  if (!failed) return undefined;
  const files = [...new Set(failed.map((f) => f.file))];
  if (files.length > MOST_FILES) return undefined;
  for (const f of files) if (f.startsWith("-") || excuses.changed.has(f) || !(await Bun.file(join(root, f)).exists())) return undefined;
  const load = loadNow();
  for (const f of files) {
    console.error(`gate: ${f} failed in repo:${task} at a load of ${load} per core; running it once alone`);
    if (!(await runFile(f))) return undefined;
  }
  return failed.map((f) => ({ task, ...f, load }));
}
