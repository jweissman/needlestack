// NS-629: a provider may emit where each identity is declared (`declaration: { path, locator?, line?, json? }` on items, pins
// and capabilities). hs adopt mutations check and parity use it before any search; a configured [adopt.mutations.missing_KIND]
// still wins; hs provider check flags a declaration that cannot be applied. The fixture's ids are DERIVED ("OR-" + a key), so
// no line of any input names them and search can find nothing: only the provider's declaration settles discovery.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hs, json, sh } from "../../../test/kyrie-fixture.ts";
import { declarationFault, validate } from "../../../packages/provider/src/index.ts";

const PROVIDER_LIB = join(import.meta.dir, "../../../packages/provider/src/index.ts");

const provider = (bad = false) => `import { readFileSync } from "node:fs";
import { emit, manifest, revision } from ${JSON.stringify(PROVIDER_LIB)};
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const at = (path: string, key: string) => ({ path, locator: '"key": "' + key + '"', json: true });
const capabilities = read("data/caps.json").map((c: any) => ({ id: "cap-" + c.key, title: c.key, path: [c.key], declaration: at("data/caps.json", c.key) }));
const items = read("data/items.json").map((x: any) => ({ id: "OR-" + x.key, what: "thing " + x.key, state: "open", declaration: at("data/items.json", x.key) }));
const pins = read("data/pins.json").map((x: any) => ({ id: "PIN-" + x.key, capability: "cap-a", claim: "claim " + x.key, holds: true, proofs: [{ file: "test/t.test.ts", test: "PIN-" + x.key }], declaration: ${bad ? '{ path: "data/gone.json", line: 1 }' : 'at("data/pins.json", x.key)'} }));
emit(manifest({ revision: revision(), capabilities, items, pins }));
`;

const list = (keys: string[]) => `[\n${keys.map((k) => `  {\n    "key": "${k}"\n  }`).join(",\n")}\n]\n`;
const ORACLE = `import { readFileSync } from "node:fs";
const bad: string[] = [];
for (const [f, keys] of [["data/items.json", ["1", "2"]], ["data/pins.json", ["1", "2"]], ["data/caps.json", ["a", "b"]]] as const)
  for (const k of keys) if (!readFileSync(f, "utf8").includes('"key": "' + k + '"')) bad.push(f + " lost " + k);
if (bad.length) { console.error(bad.join("\\n")); process.exit(1); }
`;
const CONFIG = `[register]
sources = ["provider:native"]

[atlas]
source = "provider:native"

[provider.native]
command = "bun scripts/provide.ts"
inputs = ["data/**", "test/**", "scripts/provide.ts"]
census = "ratchets/haystack-census.json"

[adopt]
provider = "native"
oracle = "bun scripts/native.ts"
`;

function repo(opts: { bad?: boolean; config?: string } = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-provider-declaration-")));
  for (const d of ["data", "test", "scripts", "ratchets"]) mkdirSync(join(root, d), { recursive: true });
  const files: Record<string, string> = {
    "data/items.json": list(["1", "2"]),
    "data/pins.json": list(["1", "2"]),
    "data/caps.json": list(["a", "b"]),
    "test/t.test.ts": `import { test } from "bun:test";\ntest("PIN-1", () => {});\ntest("PIN-2", () => {});\n`,
    "scripts/provide.ts": provider(opts.bad),
    "scripts/native.ts": ORACLE,
    ".haystack": CONFIG + (opts.config ?? ""),
  };
  for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);
  sh(root, "init", "--quiet", "-b", "main");
  sh(root, "add", "-A");
  sh(root, "commit", "--quiet", "-m", "base");
  if (!opts.bad) {
    hs(root, "verify");
    hs(root, "ratchets", "--update");
    sh(root, "add", "-A");
    sh(root, "commit", "--quiet", "-m", "census");
  }
  return root;
}
const T = 180_000;

describe("NS-629: a provider-emitted declaration settles discovery", () => {
  test("mutations check removes each identity where the provider says, source provider, whole JSON object", () => {
    const root = repo();
    const r = hs(root, "adopt", "mutations", "check", "--json");
    expect(r.code, r.all).toBe(0);
    const report = json(r.out);
    expect(report.confirmed).toBe(true);
    for (const [kind, file] of [["item", "data/items.json"], ["pin", "data/pins.json"], ["capability", "data/caps.json"]] as const) {
      const m = report.mutations.find((x: any) => x.kind === kind);
      expect(m.counts).toBe(true);
      expect(m.declaration).toMatchObject({ path: file, source: "provider" });
      expect(m.mutation).toContain("the whole JSON object holding it");
    }
    expect(hs(root, "adopt", "mutations", "check").out).toContain("(provider)");
  }, T);

  test("a configured declaration wins over the provider's", () => {
    const root = repo({ config: `\n[adopt.mutations.missing_item]\ndeclared = { file = "data/items.json", locator = '"key": "2"', json = true }\n` });
    const m = json(hs(root, "adopt", "mutations", "check", "--json").out).mutations.find((x: any) => x.kind === "item");
    expect(m.declaration.source).toBe("configured");
    expect(m.declaration.text).toContain('"key": "2"');
  }, T);

  test("parity runs missing item, pin and capability from the provider's declarations", () => {
    const root = repo();
    const p = json(hs(root, "adopt", "parity", "--json").out);
    for (const c of ["missing item", "missing pin", "missing capability"]) {
      const one = p.cases.find((x: any) => x.case === c);
      expect(one.verdict, JSON.stringify(one)).not.toBe("not run");
      expect(one.why).toContain("(provider)");
    }
  }, T);
});

describe("NS-629: a bad declaration is a finding, not a crash", () => {
  test("hs provider check names it", () => {
    const root = repo({ bad: true });
    const r = hs(root, "provider", "check", "--name", "native", "--no-worktree", "--json");
    expect(r.code, r.all).toBe(1);
    expect(r.all).toContain("declaration names data/gone.json, which does not exist");
  }, T);

  test("validate: shape, missing path, locator not found, line out of range", () => {
    const root = repo();
    expect(declarationFault("x", { path: "data/items.json", locator: '"key": "1"' }, root)).toBeUndefined();
    expect(declarationFault("x", { path: "data/items.json", line: 3 }, root)).toBeUndefined();
    expect(declarationFault("x", { path: "data/nope.json", line: 1 }, root)).toContain("does not exist");
    expect(declarationFault("x", { path: "data/items.json", locator: "zzz" }, root)).toContain("not found");
    expect(declarationFault("x", { path: "data/items.json", line: 999 }, root)).toContain("past the end");
    expect(declarationFault("x", { path: "data/items.json" }, root)).toContain("needs a path");
    expect(declarationFault("x", "data/items.json", root)).toContain("needs a path");
    const faults = validate({ schema: 1, revision: "r", capabilities: [{ id: "c", declaration: { path: "data/items.json", line: 999 } }] }, { root });
    expect(faults.some((f) => f.rule === "declared" && f.id === "c")).toBe(true);
  });
});

describe("NS-629: a declaration stays inside the repository and is read once per file", () => {
  test("a path that leaves the repository, or is absolute, is a finding", () => {
    expect(declarationFault("pin P", { path: "../outside.md", line: 1 })).toContain("stay inside it");
    expect(declarationFault("pin P", { path: "doc/../../outside.md", line: 1 })).toContain("stay inside it");
    expect(declarationFault("pin P", { path: "/etc/hosts", line: 1 })).toContain("stay inside it");
    expect(declarationFault("pin P", { path: "doc/../doc/a.md", line: 1 })).toBeUndefined();
  });

  test("validate reads a file declared by many identities once", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-decl-once-")));
    writeFileSync(join(root, "register.md"), Array.from({ length: 2000 }, (_, i) => `| OR-${i} | row |`).join("\n"));
    const files = new Map<string, string[] | null>();
    for (let i = 0; i < 2000; i++) expect(declarationFault(`item OR-${i}`, { path: "register.md", locator: `| OR-${i} |` }, root, files)).toBeUndefined();
    expect(files.size).toBe(1);
  });
});
