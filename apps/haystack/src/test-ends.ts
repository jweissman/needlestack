// How each test of a run ended, from the runner's JUnit report, and which of them a name means.

export type TestEnd = "passed" | "failed" | "skipped";

/** A nested test's name with one separator: the run records `group > test`, a map may say `group › test`, cargo's `group::test` or unittest's `Group.test_it` (NS-1133), and a provider bun's own `group test`. */
export const plainName = (test: string) => test.replace(/^(\w+)\.(test\w*)$/, "$1 $2").replace(/ [>›] |(?<=\w)::(?=\w)/g, " ");

/** What each example fills in a test's name: `${x}` in a template, and %s and its like in one of test.each or describe.each (NS-1040). */
const FILLED = /\$\{[^}]*\}|%[sdifjop#]/;

/**
 * The names among these that answer to the name a pin gives. Where none is that name whole, those that end in it, from a group's start: a repository may leave
 * out the outer groups, as the largest adopter's own runner does (NS-1033).
 */
export function namesOf(tests: Record<string, unknown>, test: string): string[] {
  const plain = plainName(test);
  const made = FILLED.test(plain) ? new RegExp(`^${plain.split(FILLED).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`, "s") : undefined;
  const is = (n: string) => (made ? made.test(n) : n === plain);
  const whole = Object.keys(tests).filter((n) => is(plainName(n)));
  return whole.length ? whole : Object.keys(tests).filter((n) => n.split(" > ").some((_, i, parts) => i > 0 && is(plainName(parts.slice(i).join(" ")))));
}

/** For a name that none of these answer to: the one that is the same test under another group, as a pin is to name it (NS-1030). */
export function otherName(names: readonly string[], test: string): string | undefined {
  const plain = plainName(test);
  const own = (n: string) => plainName(n.split(" > ").at(-1)!);
  const [found] = names.filter((n) => plain === own(n) || plain.endsWith(` ${own(n)}`)).sort((a, b) => own(b).length - own(a).length || a.length - b.length || (a < b ? -1 : 1));
  return found && plainName(found);
}

/**
 * How the test a pin names ended, by its name however it is joined. One named by its template (`works on ${example}`, `works on %s`) is every test made from it. Where
 * several answer to the name, one that did not pass is the answer.
 */
export function endOf(tests: Record<string, TestEnd>, test: string): TestEnd | undefined {
  if (Object.hasOwn(tests, test)) return tests[test];
  const ends = namesOf(tests, test).map((n) => tests[n]!);
  return ends.find((e) => e === "failed") ?? ends.find((e) => e !== "passed") ?? ends[0];
}

const unescape = (s: string) => s.replace(/&(lt|gt|quot|apos|amp|#10);/g, (_, e: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&", "#10": "\n" })[e]!);

/** Two tests may share a name: the name passed only when each of them did. */
const RANK: TestEnd[] = ["passed", "skipped", "failed"];
const worse = (a: TestEnd, b: TestEnd): TestEnd => (RANK.indexOf(a) > RANK.indexOf(b) ? a : b);

/** Each spec's tests from a bun JUnit report: describes outermost first, joined by " > ", as a pin names them. `twice` is told the names two tests share. */
export function specResults(xml: string, twice?: Set<string>): Map<string, { ms: number; tests: Record<string, TestEnd> }> {
  const out = new Map<string, { ms: number; tests: Record<string, TestEnd> }>();
  const suites: string[] = [];
  let file: { ms: number; tests: Record<string, TestEnd> } | undefined;
  let at = "";
  let test: { name: string; ended: TestEnd } | undefined;
  const close = () => {
    if (test && file) {
      if (Object.hasOwn(file.tests, test.name)) twice?.add(`${at}\0${test.name}`);
      const had = Object.hasOwn(file.tests, test.name) ? file.tests[test.name]! : "passed";
      file.tests[test.name] = worse(had, test.ended);
    }
    test = undefined;
  };
  for (const m of xml.matchAll(/<(\/?)(testsuite|testcase|failure|skipped|error)\b((?:[^>"]|"[^"]*")*?)(\/?)>/g)) {
    const [, end, tag, attrs, alone] = m as unknown as string[];
    const attr = (k: string) => unescape(new RegExp(`\\b${k}="([^"]*)"`).exec(attrs!)?.[1] ?? "");
    if (tag === "testsuite") {
      if (end) suites.pop();
      else {
        if (!suites.length) out.set((at = attr("file")), (file = out.get(at) ?? { ms: Math.round(Number(attr("time")) * 1000) || 0, tests: {} }));
        if (!alone) suites.push(attr("name"));
      }
    } else if (tag === "testcase") {
      if (!end) test = { name: [...suites.slice(1), attr("name")].join(" > "), ended: "passed" };
      if (end || alone) close();
    } else if (test && !end) test.ended = tag === "skipped" ? "skipped" : "failed";
  }
  return out;
}

/** The files whose tests hs runs itself: JavaScript and TypeScript by bun, Python, Rust. Of any other, a provider may list the tests and run them (NS-1154). */
export const hsRuns = (file: string): boolean => /\.(m?[jt]sx?|cjs|mts|cts|py|rs)$/.test(file);

/** Each test of any tool's JUnit report: the suites around it, its class, its name, how it ended, and the first line of what a failed one said. */
export function junitCases(xml: string): { suites: string[]; cls: string; name: string; ended: TestEnd; why?: string }[] {
  const out: ReturnType<typeof junitCases> = [];
  const suites: string[] = [];
  for (const m of xml.matchAll(/<(\/?)testsuite\b((?:[^>"]|"[^"]*")*?)(\/?)>|<testcase\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const [, end, suite, alone, test, inside = ""] = m;
    const attr = (k: string) => unescape(new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(suite ?? test ?? "")?.[1] ?? "");
    if (test === undefined) {
      if (end) suites.pop();
      else if (!alone) suites.push(attr("name"));
      continue;
    }
    const bad = /<(?:failure|error)\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/(?:failure|error)>)/.exec(inside);
    const why = bad && (unescape(/\bmessage="([^"]*)"/.exec(bad[1]!)?.[1] ?? "") || unescape((bad[2] ?? "").replace(/<!\[CDATA\[|\]\]>/g, ""))).trim().split("\n")[0];
    out.push({ suites: suites.filter(Boolean), cls: attr("classname"), name: attr("name"), ended: bad ? "failed" : /<skipped\b/.test(inside) ? "skipped" : "passed", ...(why ? { why } : {}) });
  }
  return out;
}

/** pytest's JUnit report of FILE, how each ended: "Class > test" for a method of a class, else the function's name. A parametrized one is all its cases. `whys` is given what a failed one said. */
export function pytestResults(xml: string, file = "", whys: Record<string, string> = {}): Record<string, TestEnd> {
  const out: Record<string, TestEnd> = {};
  const module = /([^/]+)\.py$/.exec(file)?.[1];
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attr = (k: string) => unescape(new RegExp(`\\b${k}="([^"]*)"`).exec(m[1]!)?.[1] ?? "");
    const cls = attr("classname").split(".").at(-1) ?? "";
    const short = attr("name").replace(/\[.*\]$/, "");
    const name = (module ? cls && cls !== module : /^Test/.test(cls)) ? `${cls} > ${short}` : short;
    const ended = /<(failure|error)\b/.test(m[3] ?? "") ? "failed" : /<skipped\b/.test(m[3] ?? "") ? "skipped" : "passed";
    const why = /<(?:failure|error)\b[^>]*?\bmessage="([^"]*)"/.exec(m[3] ?? "")?.[1];
    if (why) whys[name] ??= unescape(why).split("\n")[0]!;
    out[name] = Object.hasOwn(out, name) ? worse(out[name]!, ended) : ended;
  }
  return out;
}
