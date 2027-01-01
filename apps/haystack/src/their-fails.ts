// The failed tests of a run that bun did not make, said as bun says them: the error, then "(fail) NAME" (NS-1129). A landing, its receipt and what hs keeps of
// past failures all read that form, so a runner known here is known to each of them. Python's unittest and pytest, node, jest, vitest, go, cargo, and a script
// that prints "FAIL: what".

import { existsSync } from "node:fs";
import { join } from "node:path";

/** A line that names a failed test; the second group, where there is one, is why. Tried in this order. */
const NAMES: RegExp[] = [
  /^FAILED (\S+::.+?)(?: - (.+))?$/, // pytest's summary
  /^FAIL: (.+)$/, // unittest, and many a script
  /^ERROR: (\w+ \([\w.]+\).*)$/, // unittest: it raised before it could fail
  /^\s*--- FAIL: (\S+)/, // go
  /^---- (\S+) stdout ----$/, // cargo, with its error
  /^test (\S+) \.\.\. FAILED$/, // cargo, as it ran
  /^\s*not ok \d+ - (.+?)(?: # .*)?$/, // TAP
  /^\s*✖ (.+) \([\d.]+m?s\)$/, // node
  /^\s*● (.+ › .+)$/, // jest
  /^\s*(?:FAIL|×)\s+(\S+\.[cm]?[jt]sx? > .+)$/, // vitest
];
/** RSpec's list of what failed: the file, then the test by its groups and name in one. */
const RSPEC = /^rspec (?:\.\/)?(\S+_spec\.rb)(?::\d+|\[[\d:]+\]) # (.+)$/;
/** The file jest is about to speak of. */
const JEST = /^\s*FAIL\s+(\S+\.[cm]?[jt]sx?)(?: \([\d.]+ m?s\))?$/;

/** The files a runner's own name for a failed test says it is in, and the test as a pin names it. Python's module is a path by another name. */
function placesOf(name: string): { file: string; test: string }[] {
  const pytest = /^([^\s:]+\.py)::(.+?)(?:\[.*\])?$/.exec(name);
  if (pytest) return [{ file: pytest[1]!, test: pytest[2]!.replaceAll("::", " > ") }];
  const vitest = /^(\S+\.[cm]?[jt]sx?) > (.+)$/.exec(name);
  if (vitest) return [{ file: vitest[1]!, test: vitest[2]! }];
  const unittest = /^(\w+) \(([\w.]+)\)/.exec(name);
  const path = unittest?.[2]!.split(".") ?? [];
  if (path.at(-1) === unittest?.[1]) path.pop(); // since Python 3.11 the test's name is said there too
  const cls = path.pop();
  return unittest && path.length ? [{ file: `${path.join("/")}.py`, test: `${cls} > ${unittest[1]}` }] : [];
}

/** What is said of a test that failed: an error by its name, go's FILE:LINE: words, or the words under cargo's "panicked at". */
const WHY = /^\s*(?:E\s+)?((?:[\w.]*(?:Error|Exception|Failure)\b(?: \[\w+\])?: .+)|assertion .*failed.*|\S+\.go:\d+: .+)$/;
/** An error stands within this many lines of its test's name. */
const NEAR = 60;
const MOST = 50;

/** Reads a run line by line; `said` gives bun's form of what failed, each test once. */
export class TheirFails {
  private readonly why = new Map<string, string | undefined>();
  private readonly files = new Map<string, string>();
  private file: string | undefined;
  private at: string | undefined;
  private since = 0;
  private panicked = false;

  read(raw: string): void {
    const line = raw.replace(/\x1b\[[\d;]*m/g, "").trimEnd();
    this.file = JEST.exec(line)?.[1] ?? this.file;
    const spec = RSPEC.exec(line);
    for (const form of NAMES) {
      const m = spec ? [line, spec[2]!] : form.exec(line);
      if (!m) continue;
      const file = spec?.[1] ?? (/^\s*● /.test(line) ? this.file : undefined);
      if (file) this.files.set(m[1]!, file);
      this.at = this.why.has(m[1]!) || this.why.size < MOST ? m[1]! : undefined;
      if (this.at) this.why.set(this.at, this.why.get(this.at) ?? m[2]);
      this.since = 0;
      this.panicked = false;
      return;
    }
    if (!this.at || ++this.since > NEAR || this.why.get(this.at)) return;
    const said = WHY.exec(line)?.[1] ?? (this.panicked && line.trim() ? line.trim() : undefined);
    if (said) this.why.set(this.at, said);
    this.panicked = / panicked at /.test(line);
  }

  /** Each failed test with the file it is in, where its runner says that and `there` has such a file (NS-960); of the others nothing is said. */
  placed(there: (file: string) => boolean): { file: string; test: string; why?: string }[] {
    return [...this.why].flatMap(([name, why]) => {
      const file = this.files.get(name);
      const found = (file ? [{ file, test: name }] : placesOf(name)).find((p) => there(p.file));
      return found ? [{ ...found, ...(why ? { why } : {}) }] : [];
    });
  }

  said(): string[] {
    return [...this.why].flatMap(([name, why]) => [...(why ? [`error: ${why}`] : []), `(fail) ${name}`]);
  }
}

/** The failed tests of a run that bun did not make, each with its file in this repository; undefined where there is none to tell. */
export function placedFails(lines: readonly string[], root: string): { file: string; test: string; why?: string }[] | undefined {
  if (lines.some((l) => l.startsWith("(fail) "))) return undefined; // bun's own, which could not all be told (flakes.ts failedTests)
  const read = new TheirFails();
  for (const l of lines) read.read(l);
  const found = read.placed((file) => !file.startsWith("/") && !file.split("/").includes("..") && existsSync(join(root, file)));
  return found.length ? found : undefined;
}

/** What a runner says at its end of the tests that passed; the first group is how many. A run of several, as cargo's crates or a script that calls two, says it several times. */
const PASSED: RegExp[] = [
  /^\s*(\d+) pass$/, // bun
  /^=+ .*?(\d+) passed.* in [\d.]+s.* =+$/, // pytest
  /^(\d+) passed.* in [\d.]+s/, // pytest -q
  /^test result: \w+\. (\d+) passed;/, // cargo
  /^(?:ℹ|#) pass (\d+)$/, // node
  /^\s*Tests:? .*?(\d+) passed/, // jest, vitest
  /^(\d+) examples?, 0 failures/, // rspec
  /^Ran (\d+) tests? in /, // unittest
];

/** How many tests passed by the runner's own words in the whole of its output, or undefined where it says nothing that is known here: then it is a command that passed. */
export function testsPassed(lines: string[]): number | undefined {
  let n: number | undefined;
  for (const raw of lines) {
    if (raw.length > 400) continue;
    const line = raw.replace(/\x1b\[[\d;]*m/g, "").trimEnd();
    for (const form of PASSED) {
      const m = form.exec(line);
      if (!m) continue;
      n = (n ?? 0) + Number(m[1]);
      break;
    }
  }
  return n;
}
