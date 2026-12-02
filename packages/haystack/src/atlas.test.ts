import { describe, expect, test } from "bun:test";
import { areaOf, atlasView, deriveAtlas, parseAtlas } from "./atlas.ts";
import { punchlist } from "./punchlist.ts";
import type { Item } from "./register.ts";

const ATLAS = `# Atlas

## I. Experience — what people see
### A. Viewport
#### 1. Navigation
- \`viewport.zoom\` Zoom and pan — pinch, wheel, keys
- \`viewport.scroll\` Scrolling
#### 2. Layout
- \`viewport.grid\` Grid
### Panels
- \`panels.dock\` Docking
## World
### A. Simulation
- \`sim.tick\` Tick
`;

const item = (id: string, over: Partial<Item> = {}): Item => ({ id, what: `${id}`, kind: "defect", state: "open", pri: "P2", needs: [], section: "", source: "r.md", line: 1, ...over });

describe("atlas", () => {
  test("headings nest; written labels are kept and missing ones assigned", () => {
    const { atlas, issues } = parseAtlas(ATLAS, "a.md");
    expect(issues).toEqual([]);
    const [one, two] = atlas.roots;
    expect([one!.path, one!.title, one!.description]).toEqual(["I", "Experience", "what people see"]);
    expect(one!.children.map((c) => c.path)).toEqual(["I.A", "I.B"]);
    expect(one!.children[0]!.children.map((c) => `${c.path} ${c.title}`)).toEqual(["I.A.1 Navigation", "I.A.2 Layout"]);
    expect(one!.children[0]!.children[0]!.capabilities[0]).toMatchObject({ id: "viewport.zoom", title: "Zoom and pan", description: "pinch, wheel, keys" });
    expect(two!.path).toBe("II");
  });

  test("structural problems are reported, not thrown", () => {
    const { issues } = parseAtlas("- `orphan` x\n## I. A\n#### deep\n- `a` one\n- `a` again\n## I. B\n", "a.md");
    expect(issues.map((i) => i.message)).toEqual([
      "capability orphan is outside any section",
      "heading jumps from level 2 to 4",
      "capability a is also listed at line 4",
      "label I is used twice",
    ]);
  });

  test("register items roll up through every level; quiet capabilities and unmapped items show", () => {
    const { atlas } = parseAtlas(ATLAS, "a.md");
    const items = [
      item("D1", { capability: "viewport.zoom", pri: "P1" }),
      item("R1", { capability: "viewport.grid", kind: "requirement" }),
      item("C1", { capability: "viewport.zoom", state: "closed" }),
      item("X1", { capability: "nowhere" }),
    ];
    const v = atlasView(atlas, items);
    expect(v.nodes[0]!.rollup).toMatchObject({ items: 3, open: 2, closed: 1, defects: 1, wanted: 1, urgent: 1, quiet: 2, capabilities: 4 });
    expect(v.nodes[0]!.children[0]!.children[1]!.rollup).toMatchObject({ items: 1, wanted: 1 });
    expect(v.unmapped.map((i) => i.id)).toEqual(["X1"]);
  });

  test("without an authored atlas, capability paths become the hierarchy", () => {
    const a = deriveAtlas([{ capability: "experience/viewport/zoom" }, { capability: "experience/panels" }, { capability: "flat" }]);
    expect(a.roots.map((r) => r.title)).toEqual(["experience", "ungrouped capabilities"]);
    expect(a.roots[0]!.children.map((c) => `${c.path} ${c.title}`)).toEqual(["I.A viewport"]);
    expect(a.roots[0]!.capabilities.map((c) => c.id)).toEqual(["experience/panels"]);
  });
});

describe("punchlist", () => {
  test("P0s come first whatever the score; then severity × impact, with sources", () => {
    const items = [
      item("A", { pri: "P2", severity: "critical", impact: "high" }), // 4 × 3 = 12
      item("B", { pri: "P0" }), // 4 × 1, but P0
      item("C", { pri: "P1", capability: "x" }),
      item("D", { pri: "P1", capability: "x" }),
      item("E", { pri: "P3" }),
      item("F", { pri: "P2", kind: "requirement" }), // not a defect
      item("G", { pri: "P2", needs: ["E"], kind: "requirement" }),
      item("H", { pri: "P2", state: "closed" }),
    ];
    const list = punchlist(items);
    expect(list.map((p) => p.item.id)).toEqual(["B", "A", "C", "D", "E"]);
    expect(list[1]).toMatchObject({ severity: 4, impact: 3, score: 12, severitySource: "severity critical", impactSource: ["impact high"] });
    expect(list[2]).toMatchObject({ severity: 3, impact: 1.5, impactSource: ["1 more in x"] });
    expect(list[4]).toMatchObject({ impactSource: ["blocks 1"] });
  });

  test("kinds are configurable; age raises impact", () => {
    const list = punchlist([item("A", { kind: "friction" }), item("B")], { kinds: ["defect"], firstSeen: new Map([["B", "2026-10-01"]]), now: new Date("2026-11-30") });
    expect(list.map((p) => [p.item.id, p.impactSource])).toEqual([["B", ["60d old"]]]);
  });
});

test("without an atlas, flat capabilities sit under the register's own areas, not its kinds", () => {
  expect([areaOf("1. Parser"), areaOf("II) Runtime"), areaOf("Defects"), areaOf("Open"), areaOf("")]).toEqual(["Parser", "Runtime", undefined, undefined, undefined]);
  const a = deriveAtlas([
    { capability: "tokenizer", section: "1. Parser" },
    { capability: "tokenizer", section: "1. Parser" },
    { capability: "eval", section: "2. Runtime" },
    { capability: "slugify", section: "Defects" },
  ]);
  expect(a.roots.map((r) => [r.title, r.capabilities.map((c) => c.id)])).toEqual([
    ["Runtime", ["eval"]],
    ["ungrouped capabilities", ["slugify"]],
    ["Parser", ["tokenizer"]],
  ]);
});

