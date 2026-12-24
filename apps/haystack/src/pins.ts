// Pins as executable docs: `- pin: CLAIM → FILE › TEST NAME` under an atlas
// capability (docs/ontology.md). A pin holds quasi-statically when its file
// declares a test of exactly that name that is not skip, todo or failing, and
// no recorded run of that test failed. `haystack pins --run` records runs.

import { tmpdir } from "node:os";
import { join } from "node:path";
import { counted, dependOn, idOf, snap } from "./gitmemo.ts";
import { allCapabilities, type Atlas } from "./atlas.ts";
import { dirtyProofInputs } from "./worktree.ts";
import { readings, recordReading, type Reading } from "./measure.ts";

export { parsePin, slug, type AtlasPin, type PinProof } from "./pin-syntax.ts";
import type { AtlasPin, PinProof } from "./pin-syntax.ts";

const CALL = /(?<![.$])\b(describe|test|it)((?:\.\w+)*)\s*\(\s*(["'`])((?:\\.|(?!\3).)*)\3/g;
/** The forms that take a condition before the name: test.skipIf(!built)("reads it", …). Whether it ran is the run's to say, so it is not disabled. */
const WHEN = /(?<![.$])\b(describe|test|it)((?:\.\w+)*\.(?:if|skipIf|todoIf|runIf))\s*\(/g;
const NAMED = /\s*\(\s*(["'`])((?:\\.|(?!\1).)*)\1/y;
const DISABLED = /\.(skip|todo|failing)\b/;
const EACH = /(?<![.$])\b(it|test|describe)((?:\.\w+)*)\.each\(\s*(\[[\s\S]*?\])\s*(?:as\s+const\s*)?\)\(\s*(["'`])((?:\\.|(?!\4).)*)\4/g;

interface Called { at: number; kind: string; marks: string; name: string }

/** Each describe, test and it with a name in quotes, in order; a describe over a table too, by the name it is written with. */
function callsOf(source: string, depth: Int32Array): Called[] {
  const plain = [...source.matchAll(CALL)].map((m) => ({ at: m.index!, kind: m[1]!, marks: m[2]!, name: m[4]! }));
  const tables = [...source.matchAll(EACH)].flatMap((m) => (m[1] === "describe" ? [{ at: m.index!, kind: m[1]!, marks: m[2]!, name: m[5]! }] : []));
  const conditional = [...source.matchAll(WHEN)].flatMap((m) => {
    if (depth[m.index!]! < 0) return [];
    let end = m.index! + m[0].length;
    for (let open = 1; open && end < source.length; end++) if (depth[end]! >= 0) open += source[end] === "(" ? 1 : source[end] === ")" ? -1 : 0;
    NAMED.lastIndex = end;
    const name = NAMED.exec(source)?.[2];
    return name === undefined ? [] : [{ at: m.index!, kind: m[1]!, marks: m[2]!, name }];
  });
  return [...plain, ...tables, ...conditional].filter((c) => depth[c.at]! >= 0).sort((a, b) => a.at - b.at).map((c) => ({ ...c, name: c.name.replace(/\\(.)/g, "$1") }));
}

/** The describe blocks enclosing an offset, outermost first (for an it.each case's full name). */
function describesAt(calls: Called[], source: string, depth: Int32Array, at: number): string[] {
  const out: { name: string; depth: number }[] = [];
  for (const c of calls) {
    if (c.at >= at) break;
    if (c.kind !== "describe") continue;
    // A describe encloses the offset when its body's depth is still open there.
    const open = source.indexOf("{", c.at);
    if (open < 0 || open > at) continue;
    while (out.length && out.at(-1)!.depth >= depth[c.at]!) out.pop();
    out.push({ name: c.name, depth: depth[c.at]! });
  }
  const here = depth[at]!;
  return out.filter((d) => d.depth < here).map((d) => d.name);
}

/**
 * Test declarations by language (NS-288, the review's TestAdapter.discover): what a pin may name in a file, read
 * quasi-statically. JavaScript and TypeScript (test, it, describe); pytest (test_ functions, and Test classes'
 * methods as "Class > method"); Go (func TestX); RSpec (describe, context and it blocks, nested by indentation).
 * Another language returns undefined: hs cannot read it, and a provider can vouch for it instead.
 */
export function declaredTestsIn(file: string, source: string): Map<string, { disabled: boolean }> | undefined {
  if (/\.(m?[jt]sx?|cjs|mts|cts)$/.test(file)) return declaredTests(source);
  if (/\.py$/.test(file)) return pytestDeclared(source);
  if (/_test\.go$/.test(file)) return goDeclared(source);
  if (/_spec\.rb$/.test(file)) return rspecDeclared(source);
  return undefined;
}

/** pytest: module-level test_ functions, and test_ methods of Test classes ("Class > method"); skip marks disable. */
export function pytestDeclared(source: string): Map<string, { disabled: boolean }> {
  const out = new Map<string, { disabled: boolean }>();
  let cls: { name: string; indent: number; disabled: boolean } | undefined;
  let marks: string[] = [];
  for (const line of source.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    if (cls && indent <= cls.indent && !/^\s*@/.test(line)) cls = undefined;
    const deco = /^\s*@(.+)$/.exec(line);
    if (deco) {
      marks.push(deco[1]!);
      continue;
    }
    const skipped = marks.some((m) => /\b(skip|skipif|xfail)\b/.test(m));
    const c = /^(\s*)class\s+(Test\w*)\b/.exec(line);
    if (c) {
      cls = { name: c[2]!, indent: c[1]!.length, disabled: skipped };
    } else {
      const f = /^(\s*)(?:async\s+)?def\s+(test\w*)\s*\(/.exec(line);
      if (f && (cls ? f[1]!.length > cls.indent : f[1]!.length === 0)) out.set(cls ? `${cls.name} > ${f[2]}` : f[2]!, { disabled: skipped || !!cls?.disabled });
    }
    marks = [];
  }
  return out;
}

/** Go: func TestX(t *testing.T). Subtests (t.Run) are named at run time and are not declared. */
export function goDeclared(source: string): Map<string, { disabled: boolean }> {
  return new Map([...source.matchAll(/^func\s+(Test\w*)\s*\(\s*\w+\s+\*testing\.T\s*\)/gm)].map((m) => [m[1]!, { disabled: false }]));
}

/** RSpec: describe/context blocks and it examples, nested by indentation; xit, xdescribe and skip disable. */
export function rspecDeclared(source: string): Map<string, { disabled: boolean }> {
  const out = new Map<string, { disabled: boolean }>();
  const stack: { name: string; indent: number; disabled: boolean }[] = [];
  for (const line of source.split("\n")) {
    const m = /^(\s*)(?:RSpec\.)?(x?)(describe|context|it|specify|example)\s*\(?\s*(?:[A-Z][\w:]*\s*,\s*)?(["'])((?:\\.|(?!\4).)*)\4/.exec(line)
      ?? /^(\s*)(?:RSpec\.)?(x?)(describe|context)\s*\(?\s*([A-Z][\w:]*)()/.exec(line);
    if (!m) continue;
    const indent = m[1]!.length;
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    const name = m[5] || m[4]!;
    const disabled = !!m[2] || stack.some((s) => s.disabled);
    if (m[3] === "describe" || m[3] === "context") stack.push({ name, indent, disabled });
    else out.set([...stack.map((s) => s.name), name].join(" > "), { disabled });
  }
  return out;
}

/** Test names a file declares, with describe blocks joined by " > ", and whether each is disabled. */
export function declaredTests(source: string): Map<string, { disabled: boolean }> {
  // The same file read twice in one process (a gate and a report both check the pins) is scanned once (NS-521).
  let hit = declared.get(source);
  if (!hit) declared.set(source, (hit = scanDeclared(source)));
  return new Map(hit);
}

const declared = new Map<string, Map<string, { disabled: boolean }>>();

/** A slash after one of these opens a regular expression; after a name or a closing bracket it divides (hsr's regex_context). */
const BEFORE_REGEX = /(?:^|[([{,;=!:?&|+\-*%^~<>]|(?<![\w$])(?:return|throw|case|yield|typeof|void|delete))\s*$/;
const REGEX = /\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n\r])*\]|[^/\\[\n\r])+\//y;

/**
 * How many braces enclose each place in the code; -1 in a comment, a string, a regular expression and a template's text. What a template computes is
 * code, and may hold templates of its own (NS-870). A quote with no end on its line is a character: the apostrophe of a text in JSX.
 */
function depthsOf(source: string): Int32Array {
  const depth = new Int32Array(source.length + 1).fill(-1);
  const templates: number[] = [];
  let d = 0;
  /** The end of a template's text from here: past its closing quote, or past the `${` that opens code again. */
  const text = (i: number): number => {
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === "\\") i++;
      else if (c === "`") return i + 1;
      else if (c === "$" && source[i + 1] === "{") return templates.push(d++), i + 2;
    }
    return i;
  };
  const quoted = (i: number, quote: string): number => {
    for (let k = i + 1; k < source.length && source[k] !== "\n"; k++) {
      if (source[k] === "\\") k++;
      else if (source[k] === quote) return k + 1;
    }
    return i + 1;
  };
  for (let i = 0; i < source.length; ) {
    const c = source[i]!;
    if (c === "/") {
      const next = source[i + 1];
      if (next === "/" || next === "*") {
        const end = next === "/" ? source.indexOf("\n", i) : source.indexOf("*/", i + 2) + 1;
        i = end <= 0 ? source.length : next === "/" ? end : end + 1;
        continue;
      }
      REGEX.lastIndex = i;
      if (BEFORE_REGEX.test(source.slice(Math.max(0, i - 80), i)) && REGEX.test(source)) {
        i = REGEX.lastIndex;
        continue;
      }
    } else if (c === "`") {
      i = text(i + 1);
      continue;
    } else if (c === '"' || c === "'") {
      i = quoted(i, c);
      continue;
    } else if (c === "}") {
      d = Math.max(0, d - 1);
      if (templates.at(-1) === d) {
        templates.pop();
        i = text(i + 1);
        continue;
      }
    }
    depth[i++] = d;
    if (c === "{") d++;
  }
  depth[source.length] = d;
  return depth;
}

function scanDeclared(source: string): Map<string, { disabled: boolean }> {
  const depth = depthsOf(source);
  const calls = callsOf(source, depth);
  const out = new Map<string, { disabled: boolean }>();
  // A literal parameterised test (the gists' it.each pins) is one test per row, named as the runner names it:
  // it.each([[1280, 800], [390, 844]] as const)("at %i by %i it holds", …) declares "at 1280 by 800 it holds" and
  // "at 390 by 844 it holds". Only literal JSON tables count: a dynamic table is not a quasi-static declaration.
  for (const m of source.matchAll(EACH)) {
    if (depth[m.index!]! < 0 || m[1] === "describe") continue;
    let rows: unknown[][];
    try {
      rows = (JSON.parse(m[3]!.replace(/"(?:\\.|[^"\\])*"|'((?:\\.|[^'\\])*)'/g, (s, one?: string) => (one === undefined ? s : JSON.stringify(one.replace(/\\(.)/g, "$1"))))) as unknown[]).map((r) => (Array.isArray(r) ? r : [r]));
    } catch {
      continue;
    }
    const prefix = describesAt(calls, source, depth, m.index!);
    for (const row of rows) {
      let k = 0;
      const name = m[5]!.replace(/\\(.)/g, "$1").replace(/%[idsfpj#]/g, () => String(row[k++]));
      out.set([...prefix, name].join(" > "), { disabled: DISABLED.test(m[2] ?? "") });
    }
  }
  const stack: { name: string; depth: number; disabled: boolean }[] = [];
  for (const c of calls) {
    const at = depth[c.at]!;
    while (stack.length && stack.at(-1)!.depth >= at) stack.pop();
    const disabled = DISABLED.test(c.marks) || stack.some((s) => s.disabled);
    if (c.kind === "describe") stack.push({ name: c.name, depth: at, disabled });
    else out.set([...stack.map((s) => s.name), c.name].join(" > "), { disabled });
  }
  return out;
}

export interface AtlasPinResult {
  name: string;
  capability: string;
  claim: string;
  holds: boolean;
  detail: string[];
  /** reference: declared and present, no recorded passing run; runner: every proof passed on its last recorded run (NS-300, NS-392). */
  proof?: "reference" | "runner";
  /** A recorded passing run exists, but for different inputs: it proves nothing about these (NS-394). Run the pin again. */
  stale?: string;
  /** Why it could not be run at all (the runner left no report): no verdict on the claim, so unknown, never "failed" (NS-393). */
  error?: string;
}

/** The pins written in the atlas, which hs judges. Whoever counts or lists the repository's pins wants `allPins`. */
export function atlasPins(atlas: Atlas): { capability: string; pin: AtlasPin }[] {
  return [...allCapabilities(atlas).values()].flatMap(({ cap }) => (cap.pins ?? []).map((pin) => ({ capability: cap.id, pin })));
}

/** Every pin on the map: those written there, and those a provider gives and judges (NS-819). */
export function allPins(atlas: Atlas): { capability: string; pin: AtlasPin; provided: boolean }[] {
  return [...allCapabilities(atlas).values()].flatMap(({ cap }) => [...(cap.pins ?? []).map((pin) => ({ capability: cap.id, pin, provided: false })), ...(cap.provided ?? []).map((pin) => ({ capability: cap.id, pin, provided: true }))]);
}

export const runName = (p: PinProof) => `${p.file} › ${p.test}`;

export function pinReadingMatches(reading: Reading, revision: string, inputs?: string): boolean {
  return reading.revision === revision && (!revision.endsWith("+dirty") || (inputs !== undefined && reading.inputs === inputs));
}

/**
 * The quasi-static check: cheap, no tests run. Recorded results are read back, but a run counts only at the revision
 * and dirty inputs it was recorded at (NS-394, NS-583).
 */
export async function checkAtlasPins(root: string, atlas: Atlas, revision: string, quarantineFile?: string): Promise<AtlasPinResult[]> {
  // One walk of the declarations per request and atlas (NS-609); each asker gets its own list.
  const done = await snap(root, `pin declarations\0${idOf(atlas)}\0${revision}\0${quarantineFile ?? ""}`, () => checkAtlasPinsNow(root, atlas, revision, quarantineFile));
  return [...done];
}

/** The tests a proof file declares, read once per request (NS-609). undefined: no such file; null: a language hs cannot read. */
function declarationsOf(root: string, file: string): Promise<Map<string, { disabled: boolean }> | null | undefined> {
  return snap(root, `declarations\0${file}`, async () => {
    counted("pin declarations");
    dependOn(join(root, file));
    const f = Bun.file(join(root, file));
    return (await f.exists()) ? (declaredTestsIn(file, await f.text()) ?? null) : undefined;
  });
}

async function checkAtlasPinsNow(root: string, atlas: Atlas, revision: string, quarantineFile?: string): Promise<AtlasPinResult[]> {
  // undefined: no such file; null: a file in a language hs cannot read (a provider can vouch for it).
  const files = new Map<string, Map<string, { disabled: boolean }> | null | undefined>();
  const held = await quarantined(root, quarantineFile);
  const last = new Map<string, boolean>();
  const elsewhere = new Set<string>();
  const recorded = readings(root, { kind: "pin" });
  const inputs = recorded.length ? dirtyProofInputs(root, revision) : undefined;
  for (const r of recorded) {
    if (typeof r.holds !== "boolean") continue;
    if (pinReadingMatches(r, revision, inputs)) last.set(r.name, r.holds);
    else if (r.holds) elsewhere.add(r.name);
  }
  const out: AtlasPinResult[] = [];
  for (const { capability, pin } of atlasPins(atlas)) {
    const detail: string[] = [];
    for (const proof of pin.proofs) {
      if (!files.has(proof.file)) {
        files.set(proof.file, await declarationsOf(root, proof.file));
      }
      const tests = files.get(proof.file);
      const t = tests?.get(proof.test);
      if (held.has(proof.file)) detail.push(`${proof.file} is quarantined${held.get(proof.file) ? `: ${held.get(proof.file)}` : ""}`);
      else if (tests === null) detail.push(`hs cannot read test declarations in ${proof.file} (it reads JS/TS, pytest, Go and RSpec); a provider can vouch for them (docs/haystack/providers.md)`);
      else if (!tests) detail.push(`${proof.file} does not exist`);
      else if (!t) detail.push(`${proof.file} declares no test named "${proof.test}"`);
      else if (t.disabled) detail.push(`"${proof.test}" is skip, todo or failing`);
      else if (last.get(runName(proof)) === false) detail.push(`"${proof.test}" failed on its last run (haystack pins --run)`);
    }
    const proof = pin.proofs.length && pin.proofs.every((p) => last.get(runName(p)) === true) ? "runner" : "reference";
    const stale = proof === "reference" && !detail.length && pin.proofs.some((p) => last.get(runName(p)) === undefined && elsewhere.has(runName(p)));
    out.push({ name: pin.id, capability, claim: pin.claim, holds: !detail.length, detail, proof, ...(stale ? { stale: `its last recorded passing run was at another revision or against different worktree inputs than ${revision}` } : {}) });
  }
  return out;
}

/**
 * Spec files held out of the suite on purpose (the gists' test/quarantine.json): a proof in one does not hold, and
 * says why. Accepts { "files": { path: reason } }, { path: reason } or [path, …]. Default: test/quarantine.json.
 */
export async function quarantined(root: string, file = "test/quarantine.json"): Promise<Map<string, string>> {
  dependOn(join(root, file));
  const f = Bun.file(join(root, file));
  if (!(await f.exists())) return new Map();
  try {
    const raw = (await f.json()) as unknown;
    const body = raw && typeof raw === "object" && !Array.isArray(raw) && "files" in raw ? (raw as { files: unknown }).files : raw;
    if (Array.isArray(body)) return new Map(body.map((p) => [String(p), ""]));
    return new Map(Object.entries(body as Record<string, unknown>).map(([p, why]) => [p, typeof why === "string" ? why : ""]));
  } catch {
    return new Map();
  }
}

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

/**
 * Keeps how pinned tests ended, for hs pins, hs verify and hs readiness to read back: whoever ran them (NS-876). `before` is the inputs as the run
 * began: where they changed under it, what it found is of no state of the files that can be named again.
 */
export function recordPinRuns(root: string, revision: string, before: string | undefined, ran: { proof: PinProof; ended?: TestEnd; cached?: boolean }[]): void {
  const at = new Date().toISOString();
  const inputs = before && before === dirtyProofInputs(root, revision) ? { inputs: before } : {};
  for (const [name, r] of new Map(ran.map((r) => [runName(r.proof), r]))) recordReading(root, { kind: "pin", name, at, revision, ...inputs, holds: r.ended === "passed", cached: !!r.cached });
}

/** Runs every pinned test file once and records each pinned test's result. */
export async function runAtlasPins(root: string, atlas: Atlas, revision: string, only?: (capability: string, pin: AtlasPin) => boolean, quarantineFile?: string): Promise<AtlasPinResult[]> {
  const chosen = atlasPins(atlas).filter(({ capability, pin }) => !only || only(capability, pin));
  const proofs = chosen.flatMap(({ pin }) => pin.proofs);
  const noReport = new Map<string, string>();
  const tmp = join(tmpdir(), `haystack-pins-${process.pid}-${Date.now()}.xml`);
  for (const file of new Set(proofs.map((p) => p.file))) {
    if (!(await Bun.file(join(root, file)).exists())) continue;
    // A runner per language (NS-288): bun for JS/TS, pytest for Python; others are checked quasi-statically only.
    const py = file.endsWith(".py");
    if (!py && !/\.(m?[jt]sx?|cjs|mts|cts)$/.test(file)) continue;
    const argv = py ? ["python3", "-m", "pytest", file, "-q", `--junitxml=${tmp}`] : ["bun", "test", `./${file}`, "--reporter=junit", `--reporter-outfile=${tmp}`];
    const inputs = dirtyProofInputs(root, revision);
    const proc = Bun.spawn(argv, { cwd: root, stdout: "ignore", stderr: "ignore" });
    await proc.exited;
    const report = Bun.file(tmp);
    // A runner that exited without writing its report (a syntax error, a missing interpreter) has said nothing about the tests: record nothing, say so (NS-393).
    if (!(await report.exists())) {
      noReport.set(file, `${py ? "pytest" : "bun test"} left no report for ${file} (exit ${proc.exitCode}): the tests did not run`);
      continue;
    }
    const said = await report.text();
    await report.delete().catch(() => {});
    const tests: Record<string, TestEnd> = py ? Object.fromEntries([...pytestResults(said)].map(([n, ok]) => [n, ok ? "passed" : "failed"])) : Object.assign({}, ...[...specResults(said).values()].map((f) => f.tests));
    recordPinRuns(root, revision, inputs, proofs.filter((p) => p.file === file).map((proof) => ({ proof, ended: endOf(tests, proof.test) })));
  }
  const ids = new Set(chosen.map(({ pin }) => pin.id));
  const pinFiles = new Map(chosen.map(({ pin }) => [pin.id, pin.proofs.map((p) => p.file)]));
  return (await checkAtlasPins(root, atlas, revision, quarantineFile))
    .filter((r) => !only || ids.has(r.name))
    .map((r) => {
      const why = (pinFiles.get(r.name) ?? []).map((f) => noReport.get(f)).find((w) => w);
      return why ? { ...r, holds: false, detail: [why, ...r.detail], error: why, proof: "reference" as const } : r;
    });
}

/**
 * The pins a validate target names (the gists' dynamic truth): an item (the pins of its capability, and any pin
 * that names it), a capability, an aspect (its label "I" or its title), or "all".
 */
export function pinsFor(atlas: Atlas, target: string, items: { id: string; capability?: string }[]): ((capability: string, pin: AtlasPin) => boolean) | string {
  if (target === "all") return () => true;
  const item = items.find((i) => i.id === target);
  if (item) return (cap, pin) => pin.item === item.id || (!!item.capability && cap === item.capability);
  const caps = allCapabilities(atlas);
  if (caps.has(target)) return (cap) => cap === target;
  const aspect = atlas.roots.find((n) => n.label === target || n.title.toLowerCase() === target.toLowerCase());
  if (aspect) {
    const inside = new Set([...caps.values()].filter(({ trail }) => trail[0] === aspect).map(({ cap }) => cap.id));
    return (cap) => inside.has(cap);
  }
  return `no item, capability or aspect "${target}" (an id like NS-12, a capability like pins, an aspect like I, or all)`;
}
