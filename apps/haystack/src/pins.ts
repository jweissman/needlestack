// Pins as executable docs: `- pin: CLAIM → FILE › TEST NAME` under an atlas
// capability (docs/ontology.md). A pin holds quasi-statically when its file
// declares a test of exactly that name that is not skip, todo or failing, and
// no recorded run of that test failed. `haystack pins --run` records runs.

import { tmpdir } from "node:os";
import { join } from "node:path";
import { allCapabilities, type Atlas } from "./atlas.ts";
import { readings, recordReading } from "./measure.ts";

export interface PinProof {
  file: string;
  test: string;
}

export interface AtlasPin {
  /** `CAPABILITY/claim-slug`. */
  id: string;
  claim: string;
  proofs: PinProof[];
  /** A register item named in a trailing `(ID)`. */
  item?: string;
  line?: number;
}

export const slug = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");

/** The text after `pin:`, or an error message. */
export function parsePin(text: string, capability: string): Omit<AtlasPin, "line"> | string {
  const arrow = /\s*(?:→|->)\s*/.exec(text);
  if (!arrow) return "pin has no → between its claim and its proof";
  const claim = text.slice(0, arrow.index).trim();
  if (!claim) return "pin has no claim";
  let rest = text.slice(arrow.index + arrow[0].length).trim();
  const ref = /\s*\(([A-Z][A-Z0-9]*-\d+)\)$/.exec(rest);
  if (ref) rest = rest.slice(0, ref.index);
  const proofs: PinProof[] = [];
  if ((rest.match(/`/g)?.length ?? 0) % 2) return "pin has an unclosed ` in its proof";
  for (const part of splitUnquoted(rest, ";").map((p) => p.trim()).filter(Boolean)) {
    // The first › or > separates the file; later ones join describe blocks.
    // A name in backticks is taken literally, so it may hold ;, ›, > or end in (ID).
    const [file, ...names] = splitUnquoted(part, "›>").map((s) => s.trim());
    if (!names.length) return `proof "${part}" has no › between file and test name`;
    const test = names.map((s) => (/^`.*`$/s.test(s) ? s.slice(1, -1) : s)).join(" > ");
    if (!file || names.some((s) => !s)) return `proof "${part}" needs a file and a test name`;
    proofs.push({ file, test });
  }
  if (!proofs.length) return "pin has no proof";
  return { id: `${capability}/${slug(claim)}`, claim, proofs, item: ref?.[1] };
}

/** Split on any of the characters in `seps` that fall outside backticks. */
function splitUnquoted(text: string, seps: string): string[] {
  const parts = [""];
  let quoted = false;
  for (const c of text) {
    if (c === "`") quoted = !quoted;
    if (!quoted && seps.includes(c)) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts;
}

const CALL = /\b(describe|test|it)((?:\.\w+)*)\s*\(\s*(["'`])((?:\\.|(?!\3).)*)\3/g;
const DISABLED = /\.(skip|todo|failing)\b/;

/** Test names a file declares, with describe blocks joined by " > ", and whether each is disabled. */
export function declaredTests(source: string): Map<string, { disabled: boolean }> {
  // Brace depth at every offset, ignoring braces inside strings and comments; comments are -1.
  const depth = new Int32Array(source.length + 1);
  let d = 0;
  for (let i = 0; i < source.length; i++) {
    depth[i] = d;
    const c = source[i]!;
    if (c === "/" && source[i + 1] === "/") {
      for (depth[i] = -1; i < source.length && source[i] !== "\n"; ) depth[++i] = -1;
    } else if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 1;
      for (depth[i] = -1; i < stop; ) depth[++i] = -1;
    } else if (c === '"' || c === "'" || c === "`") {
      for (i++; i < source.length && source[i] !== c; i++) {
        depth[i] = d;
        if (source[i] === "\\") depth[++i] = d;
      }
      depth[i] = d;
    } else if (c === "{") d++;
    else if (c === "}") d--;
  }
  const out = new Map<string, { disabled: boolean }>();
  const stack: { name: string; depth: number; disabled: boolean }[] = [];
  for (const m of source.matchAll(CALL)) {
    const at = depth[m.index!]!;
    if (at < 0) continue;
    while (stack.length && stack.at(-1)!.depth >= at) stack.pop();
    const name = m[4]!.replace(/\\(.)/g, "$1");
    const disabled = DISABLED.test(m[2]!) || stack.some((s) => s.disabled);
    if (m[1] === "describe") stack.push({ name, depth: at, disabled });
    else out.set([...stack.map((s) => s.name), name].join(" > "), { disabled });
  }
  return out;
}

export interface AtlasPinResult {
  name: string;
  capability: string;
  claim: string;
  holds: boolean;
  detail: string[];
}

export function atlasPins(atlas: Atlas): { capability: string; pin: AtlasPin }[] {
  return [...allCapabilities(atlas).values()].flatMap(({ cap }) => (cap.pins ?? []).map((pin) => ({ capability: cap.id, pin })));
}

const runName = (p: PinProof) => `${p.file} › ${p.test}`;

/** The quasi-static check: cheap, no tests run. Recorded results are read back. */
export async function checkAtlasPins(root: string, atlas: Atlas): Promise<AtlasPinResult[]> {
  const files = new Map<string, Map<string, { disabled: boolean }> | undefined>();
  const last = new Map<string, boolean>();
  for (const r of readings(root, { kind: "pin" })) if (typeof r.holds === "boolean") last.set(r.name, r.holds);
  const out: AtlasPinResult[] = [];
  for (const { capability, pin } of atlasPins(atlas)) {
    const detail: string[] = [];
    for (const proof of pin.proofs) {
      if (!files.has(proof.file)) {
        const f = Bun.file(join(root, proof.file));
        files.set(proof.file, (await f.exists()) ? declaredTests(await f.text()) : undefined);
      }
      const tests = files.get(proof.file);
      const t = tests?.get(proof.test);
      if (!tests) detail.push(`${proof.file} does not exist`);
      else if (!t) detail.push(`${proof.file} declares no test named "${proof.test}"`);
      else if (t.disabled) detail.push(`"${proof.test}" is skip, todo or failing`);
      else if (last.get(runName(proof)) === false) detail.push(`"${proof.test}" failed on its last run (haystack pins --run)`);
    }
    out.push({ name: pin.id, capability, claim: pin.claim, holds: !detail.length, detail });
  }
  return out;
}

/** Bun's JUnit report: full test name (describes joined by " > ") → passed. Skipped tests are left out. */
export function junitResults(xml: string): Map<string, boolean> {
  const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#10;/g, "\n").replace(/&amp;/g, "&");
  const out = new Map<string, boolean>();
  const suites: string[] = [];
  let open: { name: string; failed: boolean; skipped: boolean } | undefined;
  const close = () => {
    if (open && !open.skipped) out.set([...suites.slice(1), open.name].join(" > "), !open.failed);
    open = undefined;
  };
  for (const m of xml.matchAll(/<(\/?)(testsuite|testcase|failure|skipped|error)\b([^>]*?)(\/?)>/g)) {
    const [, end, tag, attrs, selfClosing] = m;
    const name = unescape(/\bname="([^"]*)"/.exec(attrs!)?.[1] ?? "");
    if (tag === "testsuite") end ? suites.pop() : suites.push(name);
    else if (tag === "testcase") {
      if (end) close();
      else {
        open = { name, failed: false, skipped: false };
        if (selfClosing) close();
      }
    } else if (open && !end) {
      if (tag === "skipped") open.skipped = true;
      else open.failed = true;
    }
  }
  return out;
}

/** Runs every pinned test file once and records each pinned test's result. */
export async function runAtlasPins(root: string, atlas: Atlas, revision: string): Promise<AtlasPinResult[]> {
  const proofs = atlasPins(atlas).flatMap(({ pin }) => pin.proofs);
  const tmp = join(tmpdir(), `haystack-pins-${process.pid}-${Date.now()}.xml`);
  for (const file of new Set(proofs.map((p) => p.file))) {
    if (!(await Bun.file(join(root, file)).exists())) continue;
    const proc = Bun.spawn(["bun", "test", `./${file}`, "--reporter=junit", `--reporter-outfile=${tmp}`], { cwd: root, stdout: "ignore", stderr: "ignore" });
    await proc.exited;
    const report = Bun.file(tmp);
    const results = (await report.exists()) ? junitResults(await report.text()) : new Map<string, boolean>();
    await report.delete().catch(() => {});
    const at = new Date().toISOString();
    for (const p of proofs.filter((p) => p.file === file))
      recordReading(root, { kind: "pin", name: runName(p), at, revision, holds: results.get(p.test) ?? false, cached: false });
  }
  return checkAtlasPins(root, atlas);
}
