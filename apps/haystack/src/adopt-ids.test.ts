// NS-539: the identity census. A fixture provider (examples/ids) emits authored ids and unidentified claims.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unidentifiedFault, validate, manifest } from "../../../packages/provider/src/index.ts";
import { planIds, readProvider, renderIds, retiredOf, writePatch } from "./adopt-ids.ts";
import { readManifest } from "./providers.ts";

const ROOT = join(import.meta.dir, "../../../examples/ids");
const config = { provider: { features: { command: "bun scripts/haystack-provider.ts", census: "ratchets/haystack-census.json" } } };
const snapshot = () => {
  const out: string[] = [];
  const walk = (d: string) => readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(join(d, e.name)) : out.push(`${join(d, e.name)} ${statSync(join(d, e.name)).mtimeMs}`)));
  walk(ROOT);
  return out.sort();
};
const plan = () => {
  const p = readProvider(ROOT, undefined, config);
  return planIds(p.name, p.m, retiredOf(ROOT, p.census, p.m));
};

test("the census counts claims with and without authored ids, by file and by capability", () => {
  const p = plan();
  expect(p.counts.pin).toEqual({ authored: 3, unidentified: 3 });
  expect(p.byFile.find((f) => f.file === "features/travel.feature")).toEqual({ file: "features/travel.feature", authored: 2, unidentified: 2 });
  expect(p.byCapability.find((c) => c.capability === "camp")).toEqual({ capability: "camp", authored: 1, unidentified: 1 });
  expect(p.notice).toContain("not an identity until a person writes it");
});

test("suggested ids follow the file's pattern, take the next free number and skip retired ids", () => {
  const p = plan();
  expect(p.retired).toBe(1);
  const got = p.suggestions.map((s) => `${s.file}:${s.line} ${s.suggested}`);
  // TR-001, TR-002 exist: the next are TR-003, TR-004 (width kept). CA-05 is retired: CA-02 is not reachable, 06 is next.
  expect(got).toEqual(["features/camp.feature:7 CA-06", "features/travel.feature:11 TR-003", "features/travel.feature:14 TR-004"]);
  expect(p.suggestions.every((s) => s.pattern.includes("next free"))).toBe(true);
});

test("with no numbered pattern to learn, no id is invented", () => {
  const m = manifest({ revision: "abcdef1", pins: [{ id: "travel/gold", capability: "t", claim: "c", holds: true, proofs: [{ file: "a", test: "b" }] }], unidentified: [{ kind: "pin", file: "f.feature", line: 3, text: "a walk", under: "t" }] });
  const p = planIds("x", m);
  expect(p.suggestions[0]!.suggested).toBeNull();
  expect(renderIds(p)).toContain("(you choose)");
});

test("--json shape and the rendered text lead with the summary and say these are suggestions", () => {
  const p = plan();
  expect(Object.keys(JSON.parse(JSON.stringify(p))).sort()).toEqual(["byCapability", "byFile", "counts", "notice", "provider", "retired", "revision", "suggestions"]);
  expect(Object.keys(p.suggestions[0]!).sort()).toEqual(["file", "kind", "line", "pattern", "suggested", "text", "under"]);
  const text = renderIds(p);
  expect(text.indexOf("Identity census")).toBe(0);
  expect(text.indexOf("with authored ids")).toBeLessThan(text.indexOf("Suggested ids"));
  expect(text).toContain("hs does not derive identity from prose, test names, paths or line numbers");
});

test("--patch writes a reviewable list, refuses a source, and nothing else in the repository changes", () => {
  const before = snapshot();
  const p = plan();
  const out = mkdtempSync(join(tmpdir(), "hs-ids-"));
  try {
    expect(() => writePatch(ROOT, p, "features/travel.feature")).toThrow("does not edit sources");
    expect(() => writePatch(ROOT, p, "../outside.md")).toThrow("outside the repository");
    expect(snapshot()).toEqual(before);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  // Written to a scratch copy of the root's name: the md and json forms.
  const scratch = mkdtempSync(join(tmpdir(), "hs-ids-root-"));
  try {
    const md = writePatch(scratch, p, "ids.md");
    expect(readFileSync(join(scratch, md), "utf8")).toContain("- [ ] line 11: `TR-003`");
    writePatch(scratch, p, "plan/ids.json");
    expect(JSON.parse(readFileSync(join(scratch, "plan/ids.json"), "utf8")).suggestions).toHaveLength(3);
    expect(existsSync(join(scratch, "ratchets"))).toBe(false);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  expect(snapshot()).toEqual(before);
});

test("a manifest's unidentified list is validated by the package and read by hs", () => {
  expect(unidentifiedFault([{ kind: "pin", file: "a", line: 1, text: "t" }])).toBeUndefined();
  expect(unidentifiedFault([{ kind: "scenario", file: "a", line: 1, text: "t" }])).toContain("kind");
  expect(unidentifiedFault([{ kind: "pin", file: "a", line: 0, text: "t" }])).toContain("1-based");
  expect(validate(manifest({ revision: "abcdef1", items: [], unidentified: [{ kind: "pin", file: "a", line: 1, text: "t" }] }))).toEqual([]);
  expect(validate({ schema: 1, revision: "abcdef1", items: [], unidentified: "x" }).map((f) => f.rule)).toContain("unidentified");
  const read = readManifest("p", JSON.stringify({ schema: 1, revision: "abcdef1234", items: [], unidentified: [{ kind: "x" }] }), "abcdef1234");
  expect(read.faults.join()).toContain("unidentified[0]");
});
