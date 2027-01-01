// Rust's tests (NS-1161): which a file declares, read and never run, and how each ended when cargo runs them. A test is named as cargo names it without the
// file's own module, `tests::adds_two`, or by its function alone. crates/hsr/src/rust_tests.rs reads a file the same way.
import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { TestEnd } from "./test-ends.ts";

/** What is no code, as a space for each character: comments (they nest), strings, raw strings and characters. A lifetime is code. */
const NO_CODE = /\/\/[^\n]*|\b(?:b|c)?r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\(?:u\{[^}]*\}|x..|.)|[^'\\\n])'/g;
function code(source: string): string {
  let text = "";
  // Comments that nest are beyond a regular expression: they are cut out first, where they open outside of everything else.
  for (let i = 0; i < source.length; ) {
    NO_CODE.lastIndex = i;
    const other = NO_CODE.exec(source);
    const block = source.indexOf("/*", i);
    if (block >= 0 && (!other || block < other.index)) {
      let [k, open] = [block + 2, 1];
      for (; open && k < source.length; k++) {
        if (source.startsWith("/*", k)) (open++, k++);
        else if (source.startsWith("*/", k)) (open--, k++);
      }
      text += `${source.slice(i, block)} `;
      i = k;
    } else if (other) {
      text += `${source.slice(i, other.index)} `;
      i = other.index + other[0].length;
    } else return text + source.slice(i);
  }
  return text;
}

const TOKEN = /#!?\s*\[[^\]]*\]|\bmod\s+(?:r#)?(\w+)\s*\{|\bfn\s+(?:r#)?(\w+)|[{};]/g;
/** #[test], and what makes one of a function: #[tokio::test], #[rstest], #[test_case(…)]. */
const TEST = /^#\s*\[\s*(?:(?:\w+\s*::\s*)*test\b|(?:\w+\s*::\s*)*(?:rstest|test_case)\b)/;
const IGNORED = /^#\s*\[\s*ignore\b/;

/** The tests of a Rust file, each by its modules in the file and its function; #[ignore] switches one off. */
export function rustDeclared(source: string): Map<string, { disabled: boolean }> {
  const out = new Map<string, { disabled: boolean }>();
  const mods: { name: string; depth: number }[] = [];
  let depth = 0;
  let marks: string[] = [];
  for (const [token, mod, fn] of code(source).matchAll(TOKEN)) {
    if (token[0] === "#") {
      marks.push(token);
      continue;
    }
    if (mod) mods.push({ name: mod, depth: depth++ });
    else if (fn) {
      if (marks.some((m) => TEST.test(m))) out.set([...mods.map((m) => m.name), fn].join(" > "), { disabled: marks.some((m) => IGNORED.test(m)) });
    } else if (token === "{") depth++;
    else if (token === "}" && mods.at(-1)?.depth === --depth) mods.pop();
    marks = [];
  }
  return out;
}

/** How cargo is asked for the tests of one file, and the modules the file itself is: what stands before its tests' names. Undefined where no Cargo.toml is above it. */
export function cargoFor(root: string, file: string): { argv: string[]; within: string[] } | undefined {
  let dir = dirname(file);
  while (!existsSync(join(root, dir, "Cargo.toml"))) {
    if (dir === ".") return undefined;
    dir = dirname(dir);
  }
  const parts = relative(dir, file).replace(/\.rs$/, "").split("/");
  const cargo = ["cargo", "test", "--no-fail-fast", "--manifest-path", join(dir, "Cargo.toml")];
  const modules = (from: number) => (["mod", "main", "lib"].includes(parts.at(-1)!) ? parts.slice(from, -1) : parts.slice(from));
  // tests/NAME.rs and tests/NAME/main.rs are programs of their own, and so is src/bin/NAME.rs.
  if (parts[0] === "tests" && parts[1]) return { argv: [...cargo, "--test", parts[1]], within: modules(2) };
  if (parts[0] === "src" && parts[1] === "bin" && parts[2]) return { argv: [...cargo, "--bin", parts[2]], within: modules(3) };
  const within = modules(parts[0] === "src" ? 1 : 0);
  return { argv: [...cargo, "--tests", ...(within.length ? [`${within.join("::")}::`] : [])], within };
}

/** How each test ended by cargo's own lines, by its name in the file, and what a failed one said. Cases (rstest, test_case) are all one test, where the file declares it. */
export function cargoResults(said: string, within: string[], declared: ReadonlySet<string> = new Set()): { tests: Record<string, TestEnd>; whys: Record<string, string> } {
  const tests: Record<string, TestEnd> = {};
  const whys: Record<string, string> = {};
  const before = within.map((m) => `${m}::`).join("");
  const named = (name: string): string | undefined => {
    if (!name.startsWith(before)) return undefined;
    const path = name.slice(before.length).split("::");
    const [whole, test] = [path.join(" > "), path.slice(0, -1).join(" > ")];
    return !declared.has(whole) && declared.has(test) ? test : whole;
  };
  const put = (name: string, ended: TestEnd) => (tests[name] = tests[name] === "failed" || ended === "failed" ? "failed" : tests[name] === "skipped" ? "skipped" : ended);
  for (const m of said.matchAll(/^test (\S+)(?: - should panic)? \.\.\. (ok|FAILED|ignored)\b/gm)) {
    const name = named(m[1]!);
    if (!name) continue;
    const ended = m[2] === "ok" ? "passed" : m[2] === "FAILED" ? "failed" : "skipped";
    put(name, ended);
  }
  for (const m of said.matchAll(/^---- (\S+) stdout ----\n(?:\s*\n)*(?:thread .* panicked at [^\n]*\n)?([^\n]*(?:\n +(?:left|right): [^\n]*)*)/gm)) {
    const name = named(m[1]!);
    if (name && m[2]!.trim()) whys[name] ??= m[2]!.trim().replace(/\n +/g, " · ");
  }
  return { tests, whys };
}

/** The tests of one Rust file, run by cargo. Where it ran none at all, what it said of why is the problem: code that does not compile says nothing of its tests. */
export async function runCargo(root: string, file: string): Promise<{ tests: Record<string, TestEnd>; whys: Record<string, string>; problem?: undefined } | { tests?: undefined; whys?: undefined; problem: string }> {
  const ask = cargoFor(root, file);
  if (!ask) return { problem: `there is no Cargo.toml above ${file}, so cargo cannot run its tests` };
  let p;
  try {
    p = Bun.spawn(ask.argv, { cwd: root, env: { ...process.env, CARGO_TERM_COLOR: "never" }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  } catch {
    return { problem: `cargo is not installed here, so the tests of ${file} did not run` };
  }
  const [out, err, exit] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (/^running \d+ tests?$/m.test(out)) return cargoResults(out, ask.within, new Set(rustDeclared(await Bun.file(join(root, file)).text()).keys()));
  return { problem: `cargo test ran nothing of ${file} (exit ${exit}): ${/^error.*$/m.exec(err)?.[0] ?? err.trim().split("\n").at(-1)}` };
}
