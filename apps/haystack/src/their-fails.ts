// The failed tests of a run that bun did not make, said as bun says them: the error, then "(fail) NAME" (NS-1129). A landing, its receipt and what hs keeps of
// past failures all read that form, so a runner known here is known to each of them. Python's unittest and pytest, node, jest, vitest, go, cargo, and a script
// that prints "FAIL: what".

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
/** What is said of a test that failed: an error by its name, go's FILE:LINE: words, or the words under cargo's "panicked at". */
const WHY = /^\s*(?:E\s+)?((?:[\w.]*(?:Error|Exception|Failure)\b(?: \[\w+\])?: .+)|assertion .*failed.*|\S+\.go:\d+: .+)$/;
/** An error stands within this many lines of its test's name. */
const NEAR = 60;
const MOST = 50;

/** Reads a run line by line; `said` gives bun's form of what failed, each test once. */
export class TheirFails {
  private readonly why = new Map<string, string | undefined>();
  private at: string | undefined;
  private since = 0;
  private panicked = false;

  read(raw: string): void {
    const line = raw.replace(/\x1b\[[\d;]*m/g, "").trimEnd();
    for (const form of NAMES) {
      const m = form.exec(line);
      if (!m) continue;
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

  said(): string[] {
    return [...this.why].flatMap(([name, why]) => [...(why ? [`error: ${why}`] : []), `(fail) ${name}`]);
  }
}
