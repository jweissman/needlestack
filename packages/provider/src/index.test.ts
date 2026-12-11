// NS-352: the provider helpers. A manifest built with them is valid and byte-stable; hs reads digests the same way.
import { expect, test } from "bun:test";
import { setDigest as hsDigest } from "../../../apps/haystack/src/providers.ts";
import { canonical, manifest, setDigest, summarize, validate } from "./index.ts";

const parts = {
  revision: "0123456789abcdef0123456789abcdef01234567",
  capabilities: [{ id: "b" }, { id: "a" }],
  items: [{ id: "I-2", what: "two", state: "open", capability: "a" }, { id: "I-1", what: "one", state: "closed" }],
  pins: [{ id: "a/x", capability: "a", claim: "x", holds: true, proofs: [{ file: "f", test: "t" }] }],
};

test("manifest() sorts lists and computes the summary, so it validates and prints the same bytes from any order (NS-352)", () => {
  const m = manifest(parts);
  expect(m.items.map((i) => i.id)).toEqual(["I-1", "I-2"]);
  expect(m.summary).toEqual(summarize(m));
  expect(m.summary.item_set).toBe(setDigest(["I-2", "I-1"]));
  expect(validate(m, { revision: parts.revision })).toEqual([]);
  const shuffled = manifest({ ...parts, items: [...parts.items].reverse(), capabilities: [...parts.capabilities].reverse() });
  expect(JSON.stringify(shuffled)).toBe(JSON.stringify(m));
  expect(canonical({ ...m, items: [...m.items].reverse() })).toBe(canonical(m));
});

test("hs and the helpers compute one set digest (NS-352)", () => {
  expect(hsDigest(["b", "a", "a"])).toBe(setDigest(["a", "b"]));
});

test("validate names the rule and the identity of each fault (NS-352)", () => {
  const m: any = manifest(parts);
  m.items[1].capability = "zzz";
  m.summary.pins = 3;
  const faults = validate(m, { revision: "fedcba9" });
  expect(faults.map((f) => f.rule).sort()).toEqual(["references", "revision", "summary"]);
  expect(faults.find((f) => f.rule === "references")!.id).toBe("I-2");
  expect(validate("x")).toEqual([{ rule: "json", message: "the manifest is not a JSON object" }]);
  const bare = validate([{ id: "X-1" }])[0]!.message;
  expect(bare).toContain("bare JSON array of 1 entry");
  expect(bare).toContain('{ "schema": 1, "revision": "<git rev>", "items": [ ... ] }');
  expect(bare).toContain("scripts/haystack-provider.ts");
});
