// How each test of a run ended, from the runner's JUnit report, and which of them a name means.

export type TestEnd = "passed" | "failed" | "skipped";

/** A nested test's name with one separator: the run records `group > test`, a map may say `group › test`, and a provider bun's own `group test`. */
export const plainName = (test: string) => test.replace(/ [>›] /g, " ");

/** The names among these that answer to the name a pin gives. */
export function namesOf(tests: Record<string, TestEnd>, test: string): string[] {
  const plain = plainName(test);
  const made = /\$\{[^}]*\}/.test(plain) ? new RegExp(`^${plain.split(/\$\{[^}]*\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`, "s") : undefined;
  return Object.keys(tests).filter((n) => (made ? made.test(plainName(n)) : plainName(n) === plain));
}

/**
 * How the test a pin names ended, by its name however it is joined. One named by its template (`works on ${example}`) is every test made from it. Where
 * several answer to the name, one that did not pass is the answer.
 */
export function endOf(tests: Record<string, TestEnd>, test: string): TestEnd | undefined {
  if (Object.hasOwn(tests, test)) return tests[test];
  const ends = namesOf(tests, test).map((n) => tests[n]!);
  return ends.find((e) => e === "failed") ?? ends.find((e) => e !== "passed") ?? ends[0];
}

const unescape = (s: string) => s.replace(/&(lt|gt|quot|apos|amp|#10);/g, (_, e: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&", "#10": "\n" })[e]!);

/** Each spec's tests from a bun JUnit report: describes outermost first, joined by " > ", as a pin names them. `twice` is told the names two tests share. */
export function specResults(xml: string, twice?: Set<string>): Map<string, { ms: number; tests: Record<string, TestEnd> }> {
  const out = new Map<string, { ms: number; tests: Record<string, TestEnd> }>();
  const suites: string[] = [];
  let file: { ms: number; tests: Record<string, TestEnd> } | undefined;
  let at = "";
  let test: { name: string; ended: TestEnd } | undefined;
  // Two tests may share a name: the name passed only when each of them did.
  const RANK: TestEnd[] = ["passed", "skipped", "failed"];
  const close = () => {
    if (test && file) {
      if (Object.hasOwn(file.tests, test.name)) twice?.add(`${at}\0${test.name}`);
      const had = Object.hasOwn(file.tests, test.name) ? file.tests[test.name]! : "passed";
      file.tests[test.name] = RANK.indexOf(had) > RANK.indexOf(test.ended) ? had : test.ended;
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

/** pytest's JUnit report: "Class > test" for a method of a Test class, else the function's name → passed. */
export function pytestResults(xml: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attr = (k: string) => unescape(new RegExp(`\\b${k}="([^"]*)"`).exec(m[1]!)?.[1] ?? "");
    const cls = attr("classname").split(".").at(-1) ?? "";
    const name = attr("name").replace(/\[.*\]$/, "");
    const body = m[3] ?? "";
    if (/<skipped\b/.test(body)) continue;
    out.set(/^Test/.test(cls) ? `${cls} > ${name}` : name, !/<(failure|error)\b/.test(body));
  }
  return out;
}
