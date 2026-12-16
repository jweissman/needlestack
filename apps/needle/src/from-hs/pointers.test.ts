import { describe, expect, test } from "bun:test";
import { parseAtlas } from "../../../haystack/src/atlas.ts";
import { keywords, pointers, renderPointers } from "./pointers.ts";

const ATLAS = parseAtlas(
  [
    "## I. Work",
    "- `agents` Agents work in a copy",
    "  - pin: a brief places the item → src/plan.test.ts › plan > an agent's brief places the item",
    "- `register` The register",
  ].join("\n"),
  "atlas.md",
).atlas;

const FILES = [
  { path: "src/plan.ts", text: "export function brief(items) {}\nfunction rankItems() {}" },
  { path: "src/plan.test.ts", text: "test(\"an agent's brief places the item\", () => {});" },
  { path: "src/ledger.ts", text: "export function appendEntry() {}" },
  { path: "src/enrich.ts", text: "export const enrichBrief = (text) => text;" },
];

describe("brief pointers", () => {
  test("item words keep the meaningful ones", () => {
    expect(keywords("Brief enrichment: a pure step adds the files an item likely touches")).toEqual(["brief", "enrichment", "pure", "step", "adds", "files"]);
  });

  test("an item points at files and functions by its words, and at its capability's pinned tests (NS-103)", () => {
    const p = pointers({ words: "Brief enrichment for agents", capability: "agents", atlas: ATLAS, files: FILES });
    expect(p.pins).toEqual([{ claim: "a brief places the item", file: "src/plan.test.ts", test: "plan > an agent's brief places the item" }]);
    // The file a pin proves from ranks first; the ledger mentions none of the words.
    expect(p.files.map((f) => f.path)).toEqual(["src/plan.test.ts", "src/enrich.ts", "src/plan.ts"]);
    expect(p.functions).toEqual([
      { path: "src/enrich.ts", name: "enrichBrief" },
      { path: "src/plan.ts", name: "brief" },
    ]);
    const text = renderPointers(p);
    expect(text).toContain("Likely files: src/plan.test.ts (brief, agents); src/enrich.ts (enrichment, brief); src/plan.ts (brief).");
    expect(text).toContain("Likely functions: enrichBrief in src/enrich.ts; brief in src/plan.ts.");
    expect(text).toContain("Pinned tests that must keep holding: src/plan.test.ts › plan > an agent's brief places the item.");
  });

  test("nothing to point at renders nothing", () => {
    expect(renderPointers(pointers({ words: "zebra quartz", capability: "unknown", atlas: ATLAS, files: FILES }))).toBe("");
  });
});
