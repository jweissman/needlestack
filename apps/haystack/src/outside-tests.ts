// Tests of a tool hs does not know (NS-1154): a provider lists them, and its `run` says how each of a file's ended, as JUnit
// (docs/design/2026-12-31-evidence-of-any-tool.md). Nothing here knows a language.
import { endOf, junitCases, type TestEnd } from "./test-ends.ts";

/** One file's tests, as its provider lists them, and how that provider runs them. */
export interface Outside { provider: string; run: string; timeout?: number; tests: Map<string, { disabled: boolean }> }

interface Listed { provider: string; tests?: { file: string; name: string; disabled?: boolean }[] }

/** What the providers list, by file. A list with no `run`, or a file that two list, is a fault of the provider's (providers.ts) and never comes here. */
export function outsideOf(results: readonly Listed[], config: { provider?: Record<string, { run?: string; timeout?: number }> }): Map<string, Outside> {
  const out = new Map<string, Outside>();
  for (const { provider, tests } of results) {
    const { run, timeout } = config.provider?.[provider] ?? {};
    for (const t of run && tests ? tests : []) {
      if (!out.has(t.file)) out.set(t.file, { provider, run: run!, timeout, tests: new Map() });
      out.get(t.file)!.tests.set(t.name, { disabled: !!t.disabled });
    }
  }
  return out;
}

/** What a report calls a test, the fullest name first: tools differ in what they put in the suites, the class and the name. */
function namesIn(c: { suites: string[]; cls: string; name: string }): string[] {
  const own = [c.name, c.name.replace(/\s*[[(].*[\])]$/, "")]; // a case of a test with parameters is that test
  const groups = [...c.suites.map((_, i) => c.suites.slice(i).join(" > ")), c.cls, c.cls.split(/[.:/\\]+/).at(-1)!].filter(Boolean);
  return [...groups.flatMap((g) => own.map((n) => `${g} > ${n}`)), ...own];
}

/** How each listed test ended by a JUnit report, what a failed one said, and the names in the report that the list has not. */
export function listedResults(xml: string, listed: ReadonlyMap<string, unknown>): { tests: Record<string, TestEnd>; whys: Record<string, string>; strays: string[] } {
  const [tests, whys, strays] = [Object.create(null) as Record<string, TestEnd>, Object.create(null) as Record<string, string>, [] as string[]];
  const rank: TestEnd[] = ["passed", "skipped", "failed"];
  for (const c of junitCases(xml)) {
    const names = namesIn(c);
    const name = names.find((n) => listed.has(n));
    if (!name) strays.push(c.cls ? `${c.cls} > ${c.name}` : c.name);
    const as = name ?? names[0]!;
    if (!tests[as] || rank.indexOf(c.ended) > rank.indexOf(tests[as])) tests[as] = c.ended;
    if (c.why) whys[as] ??= c.why;
  }
  return { tests, whys, strays };
}

export type OutsideRun = { tests: Record<string, TestEnd>; whys: Record<string, string>; strays: string[]; problem?: undefined } | { tests?: undefined; whys?: undefined; problem: string };

/**
 * Runs one file's tests as its provider says. The file is given as data, never read by the shell as a command. A report is believed only where the run ended as it
 * says: a bad exit with no failure, or a listed test that it does not speak of, says nothing of the file.
 */
export async function runOutside(root: string, file: string, by: Omit<Outside, "provider">): Promise<OutsideRun> {
  const { shell } = await import("./shell.ts");
  const r = await shell(`${by.run} "$@"`, root, {}, undefined, undefined, by.timeout, [file]);
  const said = r.stderr?.filter((l) => l.trim()).slice(-2).join(" ");
  const because = said ? `: ${said}` : "";
  if (r.timedOut) return { problem: `${by.run} ${file} ${r.timedOut}` };
  if (!/<testcase\b/.test(r.stdout)) return { problem: `${by.run} ${file} reported no test (exit ${r.exitCode})${because}` };
  const { tests, whys, strays } = listedResults(r.stdout, by.tests);
  if (Object.values(tests).includes("failed")) return { tests, whys, strays };
  if (r.exitCode !== 0) return { problem: `${by.run} ${file} exited ${r.exitCode}, and its report has no failure${because}` };
  const silent = [...by.tests].filter(([name, t]) => !t.disabled && !endOf(tests, name)).map(([name]) => name);
  if (silent.length) return { problem: `${by.run} ${file} said nothing of ${silent.slice(0, 3).join(", ")}${silent.length > 3 ? ` and ${silent.length - 3} more` : ""}` };
  return { tests, whys, strays };
}
