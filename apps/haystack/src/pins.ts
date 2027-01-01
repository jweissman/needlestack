// Pins as executable docs: `- pin: CLAIM → FILE › TEST NAME` under an atlas
// capability (docs/ontology.md). A pin holds quasi-statically when its file
// declares a test of exactly that name that is not skip, todo or failing, and
// no recorded run of that test failed. `haystack pins --run` records runs.

import { tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { counted, dependOn, idOf, ranSomething, snap } from "./gitmemo.ts";
import { allCapabilities, type Atlas } from "./atlas.ts";
import { DeclaredTests } from "./declared-tests.ts";
import { dirtyProofInputs } from "./worktree.ts";
import { readings, recordReading, type Reading } from "./measure.ts";

export { parsePin, slug, type AtlasPin, type PinProof } from "./pin-syntax.ts";
import type { AtlasPin, PinProof } from "./pin-syntax.ts";
export { endOf, namesOf, otherName, plainName, pytestResults, specResults, type TestEnd } from "./test-ends.ts";
import { type ProofRun, pythonEnv, runUnittest } from "./unittest.ts";
import { endOf, hsRuns, namesOf, otherName, pytestResults, specResults, type TestEnd } from "./test-ends.ts";
import { runCargo, rustDeclared } from "./rust-tests.ts";
import { forgetBetween } from "./stays.ts";

const CALL = /(?<![.$])\b(describe|test|it)((?:\.\w+)*)\s*\(\s*(["'`])((?:\\.|(?!\3).)*)\3/g;
/** The forms that take a condition before the name: test.skipIf(!built)("reads it", …). Whether it ran is the run's to say, so it is not disabled. */
const WHEN = /(?<![.$])\b(describe|test|it)((?:\.\w+)*\.(?:if|skipIf|todoIf|runIf))\s*\(/g;
const NAMED = /\s*\(\s*(["'`])((?:\\.|(?!\1).)*)\1/y;
const JS = /\.(m?[jt]sx?|cjs|mts|cts)$/;
const DISABLED = /\.(skip|todo|failing)\b/;
const EACH = /(?<![.$])\b(it|test|describe)((?:\.\w+)*)\.each\(\s*(\[[\s\S]*?\])\s*(?:as\s+const\s*)?\)\(\s*(["'`])((?:\\.|(?!\4).)*)\4/g;

/** What stands after the name and switches the test off, as node's runner has it: { skip: true }, { todo: "later" }. One that is reckoned is the run's to say. */
const OFF = /\s*,\s*\{[^{}]*?\b(?:skip|todo)["']?\s*:\s*(?:true\b|["'`][^"'`])/y;
const switchedOff = (source: string, end: number): boolean => ((OFF.lastIndex = end), OFF.test(source));

interface Called { at: number; kind: string; off: boolean; name: string }

/** Each describe, test and it with a name in quotes, in order; a describe over a table too, by the name it is written with. */
function callsOf(source: string, depth: Int32Array): Called[] {
  const plain = [...source.matchAll(CALL)].map((m) => ({ at: m.index!, kind: m[1]!, off: DISABLED.test(m[2]!) || switchedOff(source, m.index! + m[0].length), name: m[4]! }));
  const tables = [...source.matchAll(EACH)].flatMap((m) => (m[1] === "describe" ? [{ at: m.index!, kind: m[1]!, off: DISABLED.test(m[2]!) || switchedOff(source, m.index! + m[0].length), name: m[5]! }] : []));
  const conditional = [...source.matchAll(WHEN)].flatMap((m) => {
    if (depth[m.index!]! < 0) return [];
    let end = m.index! + m[0].length;
    for (let open = 1; open && end < source.length; end++) if (depth[end]! >= 0) open += source[end] === "(" ? 1 : source[end] === ")" ? -1 : 0;
    NAMED.lastIndex = end;
    const name = NAMED.exec(source)?.[2];
    return name === undefined ? [] : [{ at: m.index!, kind: m[1]!, off: DISABLED.test(m[2]!) || switchedOff(source, NAMED.lastIndex), name }];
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
 * quasi-statically. JavaScript and TypeScript (test, it, describe); Python (test_ functions, and the methods of Test
 * classes and of unittest's TestCases as "Class > method"); Go (func TestX); RSpec (describe, context and it blocks, nested by indentation); Rust (#[test] functions, by their modules).
 * Another language returns undefined: hs cannot read it, and a provider can vouch for it instead.
 */
export function declaredTestsIn(file: string, source: string): Map<string, { disabled: boolean }> | undefined {
  if (JS.test(file)) return declaredTests(source);
  if (/\.py$/.test(file)) return pytestDeclared(source);
  if (/_test\.go$/.test(file)) return goDeclared(source);
  if (/_spec\.rb$/.test(file)) return rspecDeclared(source);
  if (/\.rs$/.test(file)) return rustDeclared(source);
  return undefined;
}

/** Python: module-level test_ functions, and test_ methods of Test classes and of unittest's TestCases ("Class > method"); skip marks disable. */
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
    const c = /^(\s*)class\s+(Test\w*|\w+(?=\s*\([^)]*TestCase\b))/.exec(line);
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
forgetBetween(() => declared.size > 2_000 && declared.clear()); // by its text, so never wrong, only large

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
      out.set([...prefix, name].join(" > "), { disabled: DISABLED.test(m[2] ?? "") || switchedOff(source, m.index! + m[0].length) });
    }
  }
  const stack: { name: string; depth: number; disabled: boolean }[] = [];
  for (const c of calls) {
    const at = depth[c.at]!;
    while (stack.length && stack.at(-1)!.depth >= at) stack.pop();
    const disabled = c.off || stack.some((s) => s.disabled);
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
  /** The proofs that do not hold, and the revision each was judged at (NS-942). */
  failed?: { spec: string; test: string; revision: string }[];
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

export const passedNow = (e: Ending | undefined): boolean => !!e?.now && e.ended === "passed";
const failedNow = (e: Ending | undefined): boolean => !!e?.now && e.ended === "failed";

/** How the test a claim names last ended. `now`: on the files as they are. No `ended`: its spec ran, and had no such test. `why`: what has changed since, where that is known. */
export interface Ending { ended?: TestEnd; now: boolean; at: string; revision: string; why?: string }

/**
 * How each of these tests ended, for whoever asks whether a claim is proved (NS-890). A run counts where everything its spec read is as it was, whatever was
 * committed since (hs proofs); or, for one with no such record, at the revision and dirty inputs it was made at (NS-394, NS-583). Of two that count, the later. `known` is what a caller has looked up of these specs.
 */
export async function endings(root: string, revision: string, proofs: PinProof[], known?: ReturnType<typeof import("./proofs.ts").known>): Promise<(p: PinProof) => Ending | undefined> {
  const recorded = readings(root, { kind: "pin" }).filter((r) => typeof r.holds === "boolean");
  const inputs = recorded.length ? dirtyProofInputs(root, revision, false) : undefined;
  const [here, any] = [new Map<string, Ending>(), new Map<string, Ending>()];
  for (const r of recorded) {
    const now = pinReadingMatches(r, revision, inputs);
    (now ? here : any).set(r.name, { ended: r.holds ? "passed" : "failed", now, at: r.at, revision: r.revision });
  }
  const { specs, tests } = known ?? await (await import("./proofs.ts")).lookup(root, [...new Set(proofs.map((p) => p.file))], [], true); // the status above is the one already asked, too
  const by = new Map(specs.map((k) => [k.spec, k]));
  const later = (a?: Ending, b?: Ending) => (a && b ? (a.at > b.at ? a : b) : (a ?? b));
  return (p) => {
    const k = by.get(p.file);
    const ended = endOf(tests(p.file), p.test);
    const mine: Ending | undefined = k?.last && { ...(ended ? { ended } : {}), now: k.state !== "must run", at: k.last.at, revision: k.last.revision, ...(k.why ? { why: k.why } : {}) };
    const was = later(mine, any.get(runName(p)));
    return later(mine?.now ? mine : undefined, here.get(runName(p))) ?? (was && { ...was, ...(mine?.why ? { why: mine.why } : {}) });
  };
}

/**
 * The quasi-static check: cheap, no tests run. Recorded results are read back, where they count for the files as they are (`endings`). With no revision, only
 * what the files declare is asked.
 */
export async function checkAtlasPins(root: string, atlas: Atlas, revision: string, quarantineFile?: string): Promise<AtlasPinResult[]> {
  // One walk of the declarations per request and atlas (NS-609); each asker gets its own list.
  return [...(await judgedPins(root, atlas, revision, quarantineFile)).claims];
}

/** How one proof of a claim stands: why it does not hold, or whether its test ran at these files and passed. */
export interface ProofHeld { fault?: string; ran: boolean }
/** Each proof's own verdict, by capability, claim, spec and test, from the walk that judges the claims (NS-1017). */
export const proofKey = (capability: string, id: string, spec: string, test: string): string => [capability, id, spec, test].join("\0");
export const checkAtlasProofs = async (root: string, atlas: Atlas, revision: string): Promise<ReadonlyMap<string, ProofHeld>> => (await judgedPins(root, atlas, revision)).proofs;

const judgedPins = (root: string, atlas: Atlas, revision: string, quarantineFile?: string) =>
  snap(root, `pin declarations\0${idOf(atlas)}\0${revision}\0${quarantineFile ?? ""}`, () => checkAtlasPinsNow(root, atlas, revision, quarantineFile));

/** The tests a proof file declares, read once per request (NS-609). undefined: no such file; null: a language hs cannot read. */
function declarationsOf(root: string, file: string, kept: DeclaredTests, outside?: Atlas["outside"]): Promise<Map<string, { disabled: boolean }> | null | undefined> {
  const listed = outside?.get(file)?.tests; // a provider's own list, for a file hs runs nothing of (NS-1154)
  if (listed) return Promise.resolve(existsSync(join(root, file)) ? listed : undefined);
  return snap(root, `declarations\0${file}`, async () => {
    counted("pin declarations");
    dependOn(join(root, file));
    const f = Bun.file(join(root, file));
    if (!(await f.exists())) return undefined;
    const text = await f.text();
    return JS.test(file) ? kept.of(text, declaredTests) : (declaredTestsIn(file, text) ?? null);
  });
}

/** A proof that names no test of its spec, and the one its spec has under another group: `named`, as a proof is to name it. */
export interface Misnamed { id: string; capability: string; spec: string; test: string; named: string }

/**
 * The proofs a provider vouches for whose test is not there (NS-1030): its word is taken that they hold, and only a run would tell. Called wrong only where the
 * spec has the test under another group: a name found nowhere may be put together as the spec runs.
 */
export async function misnamed(root: string, atlas: Atlas): Promise<Misnamed[]> {
  const kept = new DeclaredTests(root);
  const out: Misnamed[] = [];
  for (const { capability, pin, provided } of allPins(atlas)) {
    for (const { file: spec, test } of provided ? pin.proofs : []) {
      const names = [...((await declarationsOf(root, spec, kept, atlas.outside))?.keys() ?? [])];
      if (namesOf(Object.fromEntries(names.map((n) => [n, "passed" as const])), test).length) continue;
      const named = otherName(names, test);
      if (named) out.push({ id: pin.id, capability, spec, test, named });
    }
  }
  kept.keep();
  return out;
}

/**
 * The test a pin names, among those its file declares: by its whole name, or by the end of it, from a group's start, as the run that proves it reads the name
 * (NS-1115). Where several end so, one that is switched off is the answer.
 */
function declaredAs(tests: Map<string, { disabled: boolean }>, test: string): { disabled: boolean } | undefined {
  const own = tests.get(test);
  if (own) return own;
  const named = namesOf(Object.fromEntries(tests), test).map((n) => tests.get(n)!);
  return named.find((t) => t.disabled) ?? named[0];
}

/**
 * What is wrong with a close that says "shown by FILE › TEST": the file is not there, or declares no such test, or has it switched off. Other words (a command
 * and what it gave) and a language hs cannot read are taken as they are said.
 */
export async function shownProblem(root: string, shown: string): Promise<string | undefined> {
  const [, file, test] = /^(\S+\.\w+) › ([^›]+)$/.exec(shown.trim()) ?? [];
  if (!file || !test) return undefined;
  const source = Bun.file(join(root, file));
  if (!(await source.exists())) return `it says "Shown-by: ${shown}", and there is no ${file}`;
  const tests = declaredTestsIn(file, await source.text());
  const found = tests && declaredAs(tests, test.trim());
  if (!tests || (found && !found.disabled)) return undefined;
  return found ? `it says "Shown-by: ${shown}", and that test is switched off` : `it says "Shown-by: ${shown}", and ${file} declares no test of that name`;
}

async function checkAtlasPinsNow(root: string, atlas: Atlas, revision: string, quarantineFile?: string): Promise<{ claims: AtlasPinResult[]; proofs: Map<string, ProofHeld> }> {
  // undefined: no such file; null: a file in a language hs cannot read (a provider can vouch for it).
  const files = new Map<string, Map<string, { disabled: boolean }> | null | undefined>();
  const held = await quarantined(root, quarantineFile);
  const kept = new DeclaredTests(root);
  const ending = revision ? await endings(root, revision, atlasPins(atlas).flatMap(({ pin }) => pin.proofs)) : () => undefined;
  const out: AtlasPinResult[] = [];
  const proofs = new Map<string, ProofHeld>();
  for (const { capability, pin } of atlasPins(atlas)) {
    const detail: string[] = [];
    const failed: NonNullable<AtlasPinResult["failed"]> = [];
    for (const proof of pin.proofs) {
      const sound = detail.length;
      if (!files.has(proof.file)) {
        files.set(proof.file, await declarationsOf(root, proof.file, kept, atlas.outside));
      }
      const tests = files.get(proof.file);
      const t = tests && declaredAs(tests, proof.test);
      if (held.has(proof.file)) detail.push(`${proof.file} is quarantined${held.get(proof.file) ? `: ${held.get(proof.file)}` : ""}`);
      else if (tests === null) detail.push(`hs cannot read test declarations in ${proof.file} (it reads JS/TS, Python, Go, RSpec and Rust); a provider can list and run them (docs/haystack/providers.md)`);
      else if (!tests) detail.push(`${proof.file} does not exist`);
      else if (!t) detail.push(`${proof.file} declares no test named "${proof.test}"`);
      else if (t.disabled) detail.push(`"${proof.test}" is skip, todo or failing`);
      else if (failedNow(ending(proof))) detail.push(`"${proof.test}" failed on its last run: ${/\.[cm]?[jt]sx?$/.test(proof.file) ? `hs proofs run ${proof.file}` : "hs pins --run"} runs it again`);
      if (detail.length > sound) failed.push({ spec: proof.file, test: proof.test, revision: ending(proof)?.revision ?? revision });
      proofs.set(proofKey(capability, pin.id, proof.file, proof.test), { ...(detail.length > sound ? { fault: detail[sound] } : {}), ran: passedNow(ending(proof)) });
    }
    const ends = pin.proofs.map(ending);
    const proof = ends.length && ends.every(passedNow) ? "runner" : "reference";
    const old = proof === "reference" && !detail.length ? ends.find((e) => e && !e.now && e.ended === "passed") : undefined;
    out.push({ name: pin.id, capability, claim: pin.claim, holds: !detail.length, detail, ...(failed.length ? { failed } : {}), proof, ...(old ? { stale: old.why ?? `its last recorded passing run was at another revision or against different worktree inputs than ${revision}` } : {}) });
  }
  kept.keep();
  return { claims: out, proofs };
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

/**
 * Keeps how pinned tests ended, for hs pins, hs verify and hs readiness to read back: whoever ran them (NS-876). `before` is the inputs as the run
 * began: where they changed under it, what it found is of no state of the files that can be named again. A test that was skipped neither passed nor failed.
 */
export function recordPinRuns(root: string, revision: string, before: string | undefined, ran: { proof: PinProof; ended?: TestEnd; cached?: boolean }[], at = new Date().toISOString()): void {
  const inputs = before && before === dirtyProofInputs(root, revision) ? { inputs: before } : {};
  for (const [name, r] of new Map(ran.map((r) => [runName(r.proof), r]))) if (r.ended !== "skipped") recordReading(root, { kind: "pin", name, at, revision, ...inputs, holds: r.ended === "passed", cached: !!r.cached });
}

/**
 * One file of tests, run by the runner of its language (NS-288): pytest for Python, or unittest where there is no pytest, cargo for Rust, and bun for the rest. A runner that ended without writing its report (a syntax
 * error, a missing interpreter) has said nothing about the tests: that is the problem, and nothing is recorded (NS-393).
 */
export async function runProof(root: string, file: string, outside?: Atlas["outside"]): Promise<ProofRun> {
  const by = outside?.get(file);
  if (by) return (await import("./outside-tests.ts")).runOutside(root, file, by);
  if (file.endsWith(".rs")) return runCargo(root, file);
  const py = file.endsWith(".py");
  const tmp = join(tmpdir(), `haystack-pins-${process.pid}-${Bun.randomUUIDv7()}.xml`);
  const argv = py ? ["python3", "-m", "pytest", file, "-q", `--junitxml=${tmp}`] : ["bun", "test", `./${file}`, "--reporter=junit", `--reporter-outfile=${tmp}`];
  const run = Bun.spawn(argv, { cwd: root, ...(py ? { env: pythonEnv() } : {}), stdout: "ignore", stderr: py ? "pipe" : "ignore" });
  const wrote = py ? await new Response(run.stderr).text() : "";
  const code = await run.exited.catch(() => undefined);
  if (/No module named '?pytest\b/.test(wrote)) return runUnittest(root, file);
  const report = Bun.file(tmp);
  if (!(await report.exists())) return { problem: `${py ? "pytest" : "bun test"} left no report for ${file} (exit ${code}): the tests did not run` };
  const said = await report.text();
  await report.delete().catch(() => {});
  const whys: Record<string, string> = {};
  return { tests: py ? pytestResults(said, file, whys) : Object.assign({}, ...[...specResults(said).values()].map((f) => f.tests)), whys };
}

/** Runs every pinned test file once and records each pinned test's result. */
export async function runAtlasPins(root: string, atlas: Atlas, revision: string, only?: (capability: string, pin: AtlasPin) => boolean, quarantineFile?: string): Promise<AtlasPinResult[]> {
  const chosen = atlasPins(atlas).filter(({ capability, pin }) => !only || only(capability, pin));
  const proofs = chosen.flatMap(({ pin }) => pin.proofs);
  const noReport = new Map<string, string>();
  for (const file of new Set(proofs.map((p) => p.file))) {
    if (!(hsRuns(file) || atlas.outside?.has(file)) || !(await Bun.file(join(root, file)).exists())) continue;
    const inputs = dirtyProofInputs(root, revision);
    const { tests, problem } = await runProof(root, file, atlas.outside);
    ranSomething();
    if (tests) recordPinRuns(root, revision, inputs, proofs.filter((p) => p.file === file).map((proof) => ({ proof, ended: endOf(tests, proof.test) })));
    else noReport.set(file, problem);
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
 * The pins a target of hs check names (the gists' dynamic truth): an item (the pins of its capability, and any pin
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
