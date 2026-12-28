import { describe, expect, test } from "bun:test";
import { areaOf, atlasView, withProvided, deriveAtlas, loadAtlas, parseAtlas, projectAtlas, renderAtlas } from "./atlas.ts";
import { normalize, parseRegister } from "./register-parse.ts";
import { punchlist } from "./punchlist.ts";
import type { Item } from "./register.ts";

test("a map and a register with Windows line endings read as with Unix ones", () => {
  const map = "# Atlas\n\n## Core\n\n- `core` Core — the middle\n  - pin: adds → src/a.test.ts › adds\n";
  const register = "# Work\n\n## Parser\n\n| id | what | state |\n| --- | --- | --- |\n| T-1 | A thing | open |\n\n- [ ] T-2 Another P1\n";
  const windows = (text: string) => text.replace(/\n/g, "\r\n");
  expect(parseAtlas(windows(map), "atlas.md")).toEqual(parseAtlas(map, "atlas.md"));
  expect(parseRegister(windows(register), "register.md")).toEqual(parseRegister(register, "register.md"));
});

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

  test("register items roll up through every level; capabilities with none filed and unmapped items show", () => {
    const { atlas } = parseAtlas(ATLAS, "a.md");
    const items = [
      item("D1", { capability: "viewport.zoom", pri: "P1" }),
      item("R1", { capability: "viewport.grid", kind: "requirement" }),
      item("C1", { capability: "viewport.zoom", state: "closed" }),
      item("X1", { capability: "nowhere" }),
    ];
    const v = atlasView(atlas, items);
    expect(v.nodes[0]!.rollup).toMatchObject({ items: 3, open: 2, closed: 1, defects: 1, wanted: 1, urgent: 1, unfiled: 2, capabilities: 4 });
    expect(v.nodes[0]!.children[0]!.children[1]!.rollup).toMatchObject({ items: 1, wanted: 1 });
    expect(v.unmapped.map((i) => i.id)).toEqual(["X1"]);
  });

  test("a broad family files against a node itself: by a heading's key or an alias, counted once, never guessed", () => {
    const text = "## I. World\n### A. Travel `travel`\n- `travel.road` Roads\n- `travel.sea` Sea\n### B. Page\n- `page.render` Render\n";
    const { atlas, issues } = parseAtlas(text, "a.md");
    expect(issues).toEqual([]);
    const items = [
      item("T-1", { capability: "travel", state: "closed" }),
      item("T-2", { capability: "travel.road" }),
      item("P-1", { capability: "page-ui", kind: "requirement" }),
      item("P-2", { capability: "pages" }),
      item("W-1", { capability: "world" }),
    ];
    const v = atlasView(atlas, items, { "page-ui": "page.render", world: "I" });
    const [world] = v.nodes;
    const travel = world!.children[0]!;
    // The family's own items stand apart from the rollup, which still counts them, once.
    expect(travel.direct.map((i) => i.id)).toEqual(["T-1"]);
    expect([travel.rollup.items, travel.rollup.open]).toEqual([2, 1]);
    expect(world!.direct.map((i) => i.id)).toEqual(["W-1"]);
    expect(world!.rollup.items).toBe(4);
    // An alias to a capability lands there; the item keeps the register's word.
    const render = world!.children[1]!.capabilities[0]!;
    expect(render.items.map((i) => [i.id, i.capability])).toEqual([["P-1", "page-ui"]]);
    // "pages" looks like "Page" but nothing says so: unmapped, not guessed.
    expect(v.unmapped.map((i) => i.id)).toEqual(["P-2"]);
    expect(v.totals.items).toBe(4);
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

test("the atlas as a projection of the register: feature items by hashtag, in the order the register uses them", async () => {
  const text = `| id | what | kind | state | capability | proof |
|---|---|---|---|---|---|
| F-1 | Trailing commas parse #parser #syntax | feature | closed | | test/tok.test.ts › tokenizer > trailing commas |
| F-2 | Errors point at the right column #errors | feature | open | | |
| F-3 | Unicode identifiers #parser #syntax | feature | open | | |
| F-4 | Line comments #parser #comments | feature | open | | |
| K-1 | Comma after a comment crashes, see issue #14 | defect | open | F-1 | |
`;
  const { items, faults } = normalize(parseRegister(text, "doc/register.md"));
  expect(faults).toEqual([]);
  expect(items.find((i) => i.id === "K-1")!.tags).toEqual([]); // #14 is an issue number, not a group
  const atlas = projectAtlas(items);
  expect(atlas.roots.map((r) => [r.title, r.children.map((c) => [c.title, c.capabilities.map((x) => `${x.id} ${x.title}`)])])).toEqual([
    ["Parser", [["Syntax", ["F-1 Trailing commas parse", "F-3 Unicode identifiers"]], ["Comments", ["F-4 Line comments"]]]],
    ["Errors", []],
  ]);
  expect(atlas.roots[1]!.capabilities.map((c) => c.id)).toEqual(["F-2"]);
  expect(atlas.roots[0]!.children[0]!.capabilities[0]!.pins![0]!.proofs).toEqual([{ file: "test/tok.test.ts", test: "tokenizer > trailing commas" }]);
  // Without an authored atlas, a register with feature items is its own atlas; defects roll up onto features.
  const loaded = await loadAtlas("/nowhere", undefined, items);
  expect(loaded.source).toBe("the register's feature items, by hashtag");
  const view = atlasView(loaded, items);
  expect(view.unmapped).toEqual([]);
});

test("the projected atlas grows up: chosen leaves, met or wanted, and items tagged with a group roll onto it", async () => {
  const text = `| id | what | kind | state | capability |
|---|---|---|---|---|
| S-1 | Trailing commas parse #parser | scenario | met | |
| S-2 | Unicode identifiers #parser | scenario | wanted | |
| S-3 | Errors point at the column #errors | scenario | wanted | |
| K-1 | Comma after a comment crashes #parser | defect | open | |
| K-2 | Slow on big files #perf | defect | open | |
| R-1 | Faster lexing | requirement | open | S-2 |
`;
  const { items } = normalize(parseRegister(text, "r.md"), { states: { closed: ["met"], open: ["wanted"] }, kinds: ["scenario", "defect", "requirement"] });
  // [atlas] kinds = ["scenario"]: scenarios are the leaves.
  const atlas = await loadAtlas("/nowhere", { kinds: ["scenario"] }, items);
  const v = atlasView(atlas, items);
  const parser = v.nodes[0]!;
  expect(parser.capabilities.map((c) => [c.id, c.status])).toEqual([["S-1", "met"], ["S-2", "wanted"]]);
  // K-1 names no scenario but is tagged #parser: it lands on the Parser group itself; R-1 names its scenario.
  expect(parser.direct.map((i) => i.id)).toEqual(["K-1"]);
  expect(parser.capabilities[1]!.items.map((i) => i.id)).toEqual(["S-2", "R-1"]); // a leaf counts among its own items, as features do
  // A tag that is no group is not a guess: K-2 stays unmapped.
  expect(v.unmapped.map((i) => i.id)).toEqual(["K-2"]);
  expect(renderAtlas(v)).toContain("✓ S-1 met");
});


test("generated labels never repeat: a 27th section is AA, not a second A (NS-325)", async () => {
  const { labelFor } = await import("./atlas.ts");
  expect([0, 25, 26, 27, 51, 52, 701, 702].map((i) => labelFor(1, i))).toEqual(["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
  expect(labelFor(3, 26)).toBe("aa");
  const labels = Array.from({ length: 800 }, (_, i) => labelFor(1, i));
  expect(new Set(labels).size).toBe(800);
});

describe("withProvided at scale (NS-611)", () => {
  test("10,000 pins on one capability publish in order, without copying per append", () => {
    const atlas = { source: "x", roots: [{ label: "a", path: "a", title: "a", depth: 0, children: [], capabilities: [{ id: "c", title: "c" }, { id: "d", title: "d" }] }] } as any;
    const pins = Array.from({ length: 10000 }, (_, i) => ({ name: `p${i}`, capability: "c", claim: `claim ${i}` }));
    const t = performance.now();
    const out = withProvided(atlas, pins);
    expect(performance.now() - t).toBeLessThan(1000);
    const [c, d] = out.roots[0]!.capabilities as any[];
    expect(c.provided.length).toBe(10000);
    expect(c.provided[0]).toEqual({ id: "p0", claim: "claim 0", proofs: [] });
    expect(c.provided[9999].id).toBe("p9999");
    expect(d.provided).toBeUndefined();
  });
});

test("a capability the map says is retired carries why; one without a reason, or under nothing, is a fault (NS-796)", () => {
  const { atlas, issues } = parseAtlas("# A\n\n## Core\n- retired: under nothing\n- `lobby` Who is up\n  - retired: with the app (docs/x.md)\n- `bare` Bare\n  - retired:\n", "a.md");
  expect(atlas.roots[0]!.capabilities).toMatchObject([{ id: "lobby", status: "retired", retired: "with the app (docs/x.md)" }, { id: "bare" }]);
  expect(atlas.roots[0]!.capabilities[1]).not.toHaveProperty("status");
  expect(issues).toEqual([{ line: 4, message: "retired is not nested under a capability" }, { line: 8, message: "capability bare is retired without saying why" }]);
});
