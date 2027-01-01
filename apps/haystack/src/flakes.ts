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
  /** What failed, on one line: the error, what was expected and received, and where (NS-723); absent when the run did not say. */
  why?: string;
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

/** The work the machine has for each core. HAYSTACK_LOAD says it in its place: a test of what a busy machine does is then the same on any. */
export const loadNow = (): number => +Number(process.env.HAYSTACK_LOAD || loadavg()[0]! / Math.max(1, cpus().length)).toFixed(2);

// Under GitHub Actions bun opens a group for each file, unless an agent runs it (CLAUDECODE), so it is not seen by running this by hand (NS-848).
const HEADER = /^(?:::group::)?([^\s:]\S*\.(?:test|spec)\.[cm]?[jt]sx?):\s*$/;

/**
 * The tests a bun run says failed, each with its file; or undefined when they cannot all be told: a failure under no file's header, an error outside
 * any test, or a count that is not the run's own (`N fail`). Pure.
 */
export function failedTests(output: string, ran: ReadonlySet<string> = new Set()): { file: string; test: string; why?: string }[] | undefined {
  const failed: { file: string; test: string; why?: string }[] = [];
  let said: string[] = []; // since the last test's result: bun prints a failure's error before its (fail) line
  let last: (typeof failed)[number] | undefined; // the result just read, when it was a failure
  // A file's last error can also come after its (fail) line (the two are written to different streams): it is that failure's when it has none.
  const settle = () => {
    const why = last && !last.why ? whyFailed(said) : undefined;
    if (why) last!.why = why;
    last = undefined;
    said = [];
  };
  let file: string | undefined;
  let count: number | undefined;
  for (const line of output.split("\n")) {
    const header = HEADER.exec(line)?.[1] ?? (ran.has(line.slice(0, -1)) ? line.slice(0, -1) : undefined);
    if (header) file = header;
    if (header || /^\s*\d+ (pass|fail)\s*$/.test(line)) settle();
    if (/^\((pass|skip|todo)\) /.test(line)) (said = []), (last = undefined);
    const test = /^\(fail\) (.+?)(?: \[[\d.]+m?s\])?\s*$/.exec(line)?.[1];
    if (test) {
      if (!file) return undefined;
      const why = whyFailed(said);
      last = { file, test, ...(why ? { why } : {}) };
      failed.push(last);
      said = [];
    } else said.push(line);
    if (/^\s*[1-9]\d* errors?\s*$/.test(line)) return undefined;
    count = Number(/^\s*(\d+) fail\s*$/.exec(line)?.[1] ?? count);
  }
  return failed.length && failed.length === count ? failed : undefined;
}

/**
 * The same of a GitHub job's log (NS-1050), which may hold several runs, each judged by its own count; one that cannot be told names nothing. Under
 * "N tests failed:" bun says every failure again, after the last file's header: those are not that file's. Pure.
 */
export function failedInLog(log: string): { file: string; test: string }[] {
  const runs: string[][] = [[]];
  let again = false;
  for (const raw of log.split(/\r?\n/)) {
    const line = raw.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /, "").replace(/\x1b\[[\d;]*m/g, "").replace(/^##\[group\]/, "");
    if (/^\s*\d+ tests? failed:\s*$/.test(line)) again = true;
    else if (/^\s*\d+ (pass|skip|todo|fail)\s*$/.test(line)) again = false;
    if (!again) runs.at(-1)!.push(line);
    if (/^\s*Ran \d+ tests? across /.test(line)) (again = false), runs.push([]);
  }
  return runs.flatMap((r) => failedTests(r.join("\n")) ?? []).map(({ file, test }) => ({ file, test }));
}

const MOST_WHY = 400;

/** The error, what was expected and received, and the first place in a test file, as one line; undefined when no error was printed. */
export function whyFailed(lines: string[]): string | undefined {
  const isError = (l: string) => /^\s*\w*[eE]rror: /.test(l);
  const at = lines.findIndex(isError);
  if (at < 0) return undefined;
  const next = lines.findIndex((l, i) => i > at && isError(l)); // another test's, when the two streams crossed
  const rest = lines.slice(at + 1, next < 0 ? undefined : next).map((l) => l.trim());
  const place = rest.map((l) => /^at .*?([^/\s(]+\.(?:test|spec)\.[cm]?[jt]sx?:\d+)/.exec(l)?.[1]).find(Boolean);
  const parts = [lines[at]!.trim(), ...rest.filter((l) => /^(Expected|Received)\b|^[-+] {2,}\S/.test(l)).map((l) => l.replace(/^([-+]) +/, "$1 ")), ...(place ? [`at ${place}`] : [])];
  const why = parts.join(" · ");
  return why.length > MOST_WHY ? `${why.slice(0, MOST_WHY - 1)}…` : why;
}

/** Each (fail) line of a failed run with what went wrong in it: bun prints a failure's error before its (fail) line. */
export function failsWithWhy(lines: string[]): { line: string; why?: string }[] {
  let from = 0;
  return lines.flatMap((line, i) => {
    if (!/^\s*\(fail\)/.test(line)) return [];
    const why = whyFailed(lines.slice(from, i));
    from = i + 1;
    return [{ line, ...(why ? { why } : {}) }];
  });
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
