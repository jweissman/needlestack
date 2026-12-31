// NS-625..628 acceptance (second agent): Kyrie's retest of v0.3.7 (issue #11) still got 9 of 12. Four things stood in the way,
// each pinned here with a fixture shaped like Kyrie's repository (a provider script reading a markdown register table,
// .feature files with @ID tags, and a JSON feature map; the provider gives no `declared`, so hs must look).
//
// Tests marked test.failing pass while the feature is missing; the implementer flips each to `test`.
//
// THE CONTRACT (where the issues left it open, chosen here; docs/decisions/2026-12-17-stricter-census-is-declared.md):
//   NS-625  A mutation that removes the identity, fails hs verify and leaves the native gate green is `stricter`.
//           `hs adopt mutations check` and `hs adopt parity` agree: without `[adopt.mutations.missing_KIND] stricter = "why"`
//           the case is "stricter, not counted" (the check's `why` and parity's `why` both contain that phrase, the
//           check's counts is false, parity's verdict stays "stricter" and the kind stays in completeness.not_run), and the
//           text output prints the line to add (`stricter = "`). With it, the case counts in both, and the reason is kept
//           in `why`. A declared kind is named in the readiness report under "provider and census integrity" (reasons).
//   NS-626  A text input over 1,000,000 bytes is searched line by line, not skipped.
//   NS-627  Declaration search ranks structure (a JSON `"id": "x"` value, a table's first cell, a bare @tag) before prose;
//           the item sample is an open item when there is one.
//   NS-628  When the declaration is a JSON id field, the mutation removes the whole enclosing object, so the file still
//           parses; the check's `mutation` names the span (`doc/feature-map.json:12-15`), parity's `why` does too, and the
//           hint offers `declared = { file = "...", locator = '...', json = true }`.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hs, json, sh } from "../../../test/kyrie-fixture.ts";

const PROVIDER_LIB = join(import.meta.dir, "../../../packages/provider/src/index.ts");

const PROVIDER = `import { readFileSync } from "node:fs";
import { emit, manifest, revision } from ${JSON.stringify(PROVIDER_LIB)};
const lines = (f: string) => readFileSync(f, "utf8").split("\\n");
const capabilities = JSON.parse(readFileSync("doc/feature-map.json", "utf8")).capabilities.map((c: any) => { if (typeof c.id !== "string") throw new Error("a capability has no id"); return { id: c.id, title: c.title, path: [c.title] }; });
const items = lines("doc/open-register.md").flatMap((l) => { const m = /^\\| (OR-\\d+) \\| (.*?) \\| (\\w+) \\|/.exec(l); return m ? [{ id: m[1], what: m[2], state: m[3] }] : []; });
const feature = lines("doc/features/travel.feature");
const pins = feature.flatMap((l, i) => { const m = /^\\s*@(PIN-\\d+)\\s*$/.exec(l); if (!m) return []; const title = (feature[i + 1] ?? "").replace(/^\\s*Scenario:\\s*/, "").trim(); return [{ id: m[1], capability: capabilities[0]?.id, claim: title, holds: true, proofs: [{ file: "test/travel.test.ts", test: m[1] + " " + title }] }]; });
emit(manifest({ revision: revision(), capabilities, items, pins }));
`;

/** The native gate. Like Kyrie's: it counts items and capabilities, not the authored scenario ids (no pin census). */
const oracle = (items: string[], capabilities: string[], pins: string[] = []) => `import { readFileSync } from "node:fs";
const read = (f: string) => readFileSync(f, "utf8");
const bad: string[] = [];
for (const id of ${JSON.stringify(items)}) if (!new RegExp("^\\\\| " + id + " \\\\|", "m").test(read("doc/open-register.md"))) bad.push("item " + id + " is missing");
for (const id of ${JSON.stringify(capabilities)}) if (!read("doc/feature-map.json").includes('"id": "' + id + '"')) bad.push("capability " + id + " is not in the map");
for (const id of ${JSON.stringify(pins)}) if (!new RegExp("^\\\\s*@" + id + "\\\\s*$", "m").test(read("doc/features/travel.feature"))) bad.push("pin " + id + " is not declared");
if (bad.length) { console.error(bad.join("\\n")); process.exit(1); }
console.log("native gate: ok");
`;

const CONFIG = `[register]
sources = ["provider:native"]

[atlas]
source = "provider:native"

[provider.native]
command = "bun scripts/provide.ts"
inputs = ["doc/**", "test/**", "scripts/provide.ts"]
census = "ratchets/haystack-census.json"

[adopt]
provider = "native"
oracle = "bun scripts/native.ts"
`;

const FEATURE = `Feature: Travel\n  @PIN-1\n  Scenario: route is continuous\n    Given a road\n\n  @PIN-2\n  Scenario: bridges bear load\n    Given a bridge\n\n  @PIN-3\n  Scenario: tolls are posted\n    Given a toll\n`;
const TABLE = (rows: [string, string][]) => `| id | what | state |\n| --- | --- | --- |\n${rows.map(([id, state]) => `| ${id} | thing ${id} | ${state} |`).join("\n")}\n`;
const FLAT_MAP = `{\n  "capabilities": [\n    { "id": "travel", "title": "Travel" },\n    { "id": "trade", "title": "Trade" },\n    { "id": "ledger", "title": "Ledger" }\n  ]\n}\n`;
const OPEN3 = TABLE([["OR-1", "open"], ["OR-2", "open"], ["OR-3", "open"]]);

interface Shape {
  register?: string;
  map?: string;
  extra?: Record<string, string>;
  items?: string[];
  capabilities?: string[];
  pins?: string[];
  config?: string;
}

/** A committed repository with an accepted census, shaped like Kyrie's. */
function repo(s: Shape = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-kyrie-retest-")));
  for (const d of ["doc/features", "test", "scripts", "ratchets"]) mkdirSync(join(root, d), { recursive: true });
  const files: Record<string, string> = {
    "doc/open-register.md": s.register ?? `# Register\n\n${OPEN3}`,
    "doc/features/travel.feature": FEATURE,
    "doc/feature-map.json": s.map ?? FLAT_MAP,
    "test/travel.test.ts": `import { test } from "bun:test";\ntest("PIN-1 route is continuous", () => {});\ntest("PIN-2 bridges bear load", () => {});\ntest("PIN-3 tolls are posted", () => {});\n`,
    "scripts/provide.ts": PROVIDER,
    "scripts/native.ts": oracle(s.items ?? ["OR-1", "OR-2", "OR-3"], s.capabilities ?? ["travel", "trade", "ledger"], s.pins),
    ".haystack": CONFIG + (s.config ?? ""),
    ".gitignore": ".DS_Store\n",
    ...s.extra,
  };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  sh(root, "init", "--quiet", "-b", "main");
  sh(root, "add", "-A");
  sh(root, "commit", "--quiet", "-m", "base");
  hs(root, "verify");
  hs(root, "ratchets", "--update");
  sh(root, "add", "-A");
  sh(root, "commit", "--quiet", "-m", "census");
  return root;
}

const check = (root: string) => hs(root, "adopt", "mutations", "check", "--json");
const entry = (report: { mutations: any[] }, kind: string) => report.mutations.find((m) => m.kind === kind)!;
const parity = (root: string) => {
  const p = hs(root, "adopt", "parity", "--json");
  return { ...p, report: JSON.parse(p.out) };
};
const caseOf = (report: any, name: string) => report.cases.find((c: any) => c.case === name);
const T = 180_000;

// Declared mutations for all three kinds in Kyrie's repository: the pin's is the stricter one (the oracle has no pin census).
const DECLARED = `
[adopt.mutations.missing_item]
declared = { file = "doc/open-register.md", locator = "| OR-2 |" }

[adopt.mutations.missing_capability]
declared = { file = "doc/feature-map.json", locator = '"id": "trade"' }
`;
const PIN = `
[adopt.mutations.missing_pin]
declared = { file = "doc/features/travel.feature", locator = "@PIN-2" }
`;
const STRICTER = `stricter = "hs holds the census of authored scenario ids; the native gate never did"\n`;

/** Asked once, for the two tests that read it (NS-1047). */
const once = <T>(make: () => T) => {
  let made: { it: T } | undefined;
  return () => (made ??= { it: make() }).it;
};
const declaredStricter = once(() => {
  const root = repo({ config: DECLARED + PIN + STRICTER });
  return { root, p: parity(root) };
});

describe("NS-625 acceptance: a stricter identity census counts only when declared", () => {
  test("the fixture is Kyrie's shape: the pin mutation removes the identity, hs verify fails, the native gate stays green (this passes today)", () => {
    const root = repo({ pins: [] });
    const r = check(root);
    const pin = entry(json(r.out), "pin");
    expect(pin.gone).toBe(true);
    expect(pin.hs_failed).toBe(true);
    expect(pin.oracle_failed).toBe(false);
    expect(pin.counts).toBe(false);
    expect(r.code).toBe(1);
  }, T);

  test("1. check: without the declaration the pin is 'stricter, not counted', and the line to add is printed", () => {
    const root = repo();
    const r = check(root);
    const pin = entry(json(r.out), "pin");
    expect(pin.counts).toBe(false);
    expect(pin.why).toContain("stricter, not counted");
    expect(r.code).toBe(1);
    const text = hs(root, "adopt", "mutations", "check");
    expect(text.out).toContain("stricter, not counted");
    expect(text.out).toContain("[adopt.mutations.missing_pin]");
    expect(text.out).toContain('stricter = "');
  }, T);

  test("2. parity: the same outcome is 'stricter, not counted', stays not run, and parity is not established (it agrees with the check)", () => {
    const root = repo({ config: DECLARED + PIN });
    const p = parity(root);
    const pin = caseOf(p.report, "missing pin");
    expect(pin.verdict).toBe("stricter");
    expect(pin.why).toContain("stricter, not counted");
    expect(pin.why).toContain('stricter = "');
    expect(p.report.completeness.not_run).toEqual(["missing pin"]);
    expect(p.report.completeness.run).toBe(11);
    expect(p.report.established).toBe(false);
    expect(p.code).toBe(1);
  }, T);

  test("3. declared: it counts in the check (exit 0) and in parity (12 of 12, established), and the reason is kept", () => {
    const { root, p } = declaredStricter();
    const r = check(root);
    expect(r.code, r.all).toBe(0);
    const pin = entry(json(r.out), "pin");
    expect(pin).toMatchObject({ gone: true, hs_failed: true, oracle_failed: false, counts: true });
    expect(pin.why).toContain("stricter");
    expect(pin.why).toContain("never did");
    expect(p.report.completeness).toEqual({ required: 12, run: 12, not_run: [] });
    expect(caseOf(p.report, "missing pin").verdict).toBe("stricter");
    expect(caseOf(p.report, "missing pin").why).toContain("never did");
    expect(p.report.established).toBe(true);
    expect(p.code).toBe(0);
  }, T);

  test("4. readiness names the census hs took over under provider and census integrity", () => {
    const { root } = declaredStricter();
    expect(hs(root, "shadow", "--adoption").code).toBe(0);
    const r = hs(root, "shadow", "report", "--gate-readiness", "--json");
    const integrity = json(r.out).responsibilities.find((x: any) => x.id === "provider-integrity");
    const said = integrity.reasons.join("\n");
    expect(said).toMatch(/stricter/);
    expect(said).toMatch(/pin/);
    expect(said).toContain("never did");
  }, T);

  test("5. a kind the native gate also counts needs no declaration: once both gates fail the stricter line is reported as unneeded", () => {
    const root = repo({ pins: ["PIN-1", "PIN-2", "PIN-3"], config: DECLARED + PIN + STRICTER });
    const r = check(root);
    expect(r.code, r.all).toBe(0);
    const pin = entry(json(r.out), "pin");
    expect(pin).toMatchObject({ oracle_failed: true, counts: true });
    expect(pin.why).toMatch(/stricter.*(no longer needed|not needed)/);
  }, T);
});

describe("NS-626 acceptance: a large input is searched, not skipped", () => {
  // Kyrie's open-register.md is 1,025,367 bytes and the row sits at line 324 of its own prose; here prose precedes the table.
  const filler = Array.from({ length: 11_000 }, (_, i) => `Historical note ${i}: the north road was walked and the bridges counted, nothing was decided here.`).join("\n");
  const register = `# Open register\n\n${filler}\n\n${OPEN3}`;
  expect(register.length).toBeGreaterThan(1_000_000);

  test("6. the item whose only row is past 1,000,000 bytes is found at its row and its mutation is effective", () => {
    const root = repo({ register });
    const r = check(root);
    const item = entry(json(r.out), "item");
    expect(item.id).toBe("OR-1");
    expect(item.declaration).toMatchObject({ path: "doc/open-register.md", source: "found" });
    expect(item.declaration.line).toBeGreaterThan(11_000);
    expect(item.declaration.text).toBe("| OR-1 | thing OR-1 | open |");
    expect(item.status).toBe("effective");
    expect(item.gone).toBe(true);
    expect(item.counts).toBe(true);
  }, T);
});

describe("NS-627 acceptance: structure before prose, and an open item as the sample", () => {
  // `access` is a common word: ten prose lines (in a file sorting before the map) name it, the map declares it once.
  const prose = Array.from({ length: 10 }, (_, i) => `Users access the system in way ${i}.`).join("\n");
  const map = `{\n  "capabilities": [\n    { "id": "access", "title": "Access" },\n    { "id": "trade", "title": "Trade" }\n  ]\n}\n`;
  const register = `# Register\n\n${TABLE([["OR-1", "closed"], ["OR-2", "open"], ["OR-3", "open"]])}`;
  const root = repo({ register, map, extra: { "doc/about.md": `# About\n\n${prose}\n` }, capabilities: ["access", "trade"] });
  const r = check(root);

  test("7. the common-word capability is found at its JSON id line within the tries, and its mutation counts", () => {
    const cap = entry(json(r.out), "capability");
    expect(cap.id).toBe("access");
    expect(cap.declaration).toMatchObject({ path: "doc/feature-map.json", source: "found" });
    expect(cap.declaration.text).toContain('"id": "access"');
    expect(cap.status).toBe("effective");
    expect(cap.counts).toBe(true);
  }, T);

  test("8. the item sample is an open item, not the closed historical row that comes first", () => {
    const item = entry(json(r.out), "item");
    expect(item.id).toBe("OR-2");
    expect(item.declaration.text).toContain("| OR-2 |");
    expect(item.counts).toBe(true);
  }, T);
});

describe("NS-628 acceptance: a capability declared in JSON is removed whole", () => {
  // Strict JSON, and the provider rejects a capability with no id: deleting only the id line breaks it, and removing the last element needs the comma before it to go.
  const map = `{\n  "capabilities": [\n    {\n      "id": "travel",\n      "title": "Travel",\n      "notes": ["roads", "bridges"]\n    },\n    {\n      "id": "trade",\n      "title": "Trade"\n    },\n    {\n      "id": "ledger",\n      "title": "Ledger"\n    }\n  ]\n}\n`;

  const checked = once(() => {
    const root = repo({ map });
    return { root, r: check(root) };
  });

  test("9. check: the whole enclosing object goes, the provider still runs and drops only that capability, and the receipt names the span", () => {
    const { r } = checked();
    const cap = entry(json(r.out), "capability");
    expect(cap.id).toBe("ledger"); // the first id the provider emits (they sort); last in the map, so the comma before it goes too
    expect(cap.declaration).toMatchObject({ path: "doc/feature-map.json", line: 13 });
    expect(cap.status).toBe("effective");
    expect(cap.gone).toBe(true);
    expect(cap.counts).toBe(true);
    expect(cap.mutation).toContain("doc/feature-map.json:12-15");
    expect(cap.hint).toContain("json = true");
    expect(cap.hint).toContain("doc/feature-map.json");
  }, T);

  test("10. parity from declared = { file, locator, json = true }: only that capability vanishes, the object whole, both gates agree, and the case names the span", () => {
    const root = repo({ map, config: `\n[adopt.mutations.missing_capability]\ndeclared = { file = "doc/feature-map.json", locator = '"id": "trade"', json = true }\n` });
    const c = caseOf(parity(root).report, "missing capability");
    expect(c.removed).toEqual(["trade"]); // the provider ran on parseable JSON and still emitted travel and ledger
    expect(c.verdict).toBe("agree");
    expect(c.why).toContain("doc/feature-map.json:8-11");
  }, T);

  test("11. (passes today, must keep) the checkout is untouched, and the line form still works on one-per-line maps", () => {
    const { root } = checked();
    expect(sh(root, "status", "--porcelain")).toBe("");
    const flat = repo({ config: `\n[adopt.mutations.missing_capability]\ndeclared = { file = "doc/feature-map.json", locator = '"id": "trade"' }\n` });
    const c = caseOf(parity(flat).report, "missing capability");
    expect(c.removed).toEqual(["trade"]);
    expect(c.why).toContain("doc/feature-map.json:4");
  }, T);
});
