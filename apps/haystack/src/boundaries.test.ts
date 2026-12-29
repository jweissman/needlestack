import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkBoundary, importGraph, importsOf, knots, mermaidBoundary, moduleOf, placedFiles, renderBoundary, updateBaseline, type BoundaryConfig } from "./boundaries.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-bounds-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));

test("imports are read from source: static, re-exports, dynamic and type-only; comments and packages are not ours", () => {
  const src = `import { a } from "./a.ts";\nimport type { B } from "../b";\nexport * from "./c.ts";\nconst d = await import("./d.ts");\n// import "./commented.ts";\nimport x from "react";\nimport "./side.ts";`;
  expect(importsOf(src)).toEqual([
    { spec: "./a.ts", typeOnly: false },
    { spec: "../b", typeOnly: true },
    { spec: "./c.ts", typeOnly: false },
    { spec: "./d.ts", typeOnly: false },
    { spec: "./side.ts", typeOnly: false },
  ]);
  const g = new Map([["a", new Set(["b"])], ["b", new Set(["c"])], ["c", new Set(["a"])], ["d", new Set(["a"])]]);
  expect(knots(g)).toEqual([["a", "b", "c"]]);
});

test("comment marks inside a line comment or a string take no import away, and those in a comment are none (NS-996)", () => {
  const specs = (src: string) => importsOf(src).map((i) => i.spec);
  expect(specs('// the receipts (landings/*.json)\nimport { a } from "./a.ts";\n/** what follows */\nimport { b } from "./b.ts";\n')).toEqual(["./a.ts", "./b.ts"]);
  expect(specs('const all = "src/**/*.ts";\nconst one = \'/*\';\nconst it = `/* ${all}`;\nawait import("./c.ts"); /* */\n')).toEqual(["./c.ts"]);
  expect(specs('const at = "https://a.b/c"; import("./d.ts");\n/* import "./e.ts"; // */ import "./f.ts";\n// it\'s import("./g.ts")\nimport "./h.ts";\n')).toEqual(["./d.ts", "./f.ts", "./h.ts"]);
});

test("a boundary is a ratchet over the set of violations: known ones hold, a new one fails, fixed ones tighten, cycles count", async () => {
  const b: BoundaryConfig = {
    modules: { app: "apps/app/**", lib: "packages/lib/**", other: "apps/other/**" },
    allow: { app: ["lib"], lib: [], other: ["lib"] },
    baseline: "ratchets/arch.json",
  };
  put("packages/lib/index.ts", `export const one = 1;`);
  put("apps/app/main.ts", `import { one } from "../../packages/lib/index.ts";\nimport { two } from "../other/two.ts";`);
  put("apps/other/two.ts", `export const two = 2;`);
  const first = await checkBoundary(root, "arch", b);
  expect(first.violations).toEqual(["apps/app/main.ts -> apps/other/two.ts"]);
  expect(first.crossing).toEqual(["app>other"]);
  updateBaseline(root, b, first, true);
  expect((await checkBoundary(root, "arch", b)).status).toBe("held");
  // A new crossing fails even though the old one is still known; a baseline is never loosened by --update.
  put("packages/lib/back.ts", `import { two } from "../../apps/other/two.ts";`);
  const worse = await checkBoundary(root, "arch", b);
  expect(worse.status).toBe("regressed");
  expect(worse.fresh).toEqual(["packages/lib/back.ts -> apps/other/two.ts"]);
  expect(() => updateBaseline(root, b, worse)).toThrow(/a baseline only tightens/);
  // A module cycle is a violation even where the allow list says nothing.
  rmSync(join(root, "packages/lib/back.ts"));
  put("apps/other/three.ts", `import { one } from "../../packages/lib/index.ts";`);
  put("packages/lib/loop.ts", `import "../../apps/other/three.ts";`);
  const loop = await checkBoundary(root, "arch", { ...b, allow: { app: ["lib", "other"] } });
  expect(loop.moduleCycles.map((c) => c.join(">"))).toContain("lib>other>lib");
  // Fixed: the crossing goes away and --update tightens the baseline.
  rmSync(join(root, "packages/lib/loop.ts"));
  put("apps/app/main.ts", `import { one } from "../../packages/lib/index.ts";`);
  const better = await checkBoundary(root, "arch", b);
  expect(better.status).toBe("improved");
  expect(better.fixed).toEqual(["apps/app/main.ts -> apps/other/two.ts"]);
  expect(updateBaseline(root, b, better).violations).toEqual([]);
  // A knot of files that import each other may not grow.
  put("apps/app/x.ts", `import "./y.ts";`);
  put("apps/app/y.ts", `import "./x.ts";`);
  const knotted = await checkBoundary(root, "arch", b);
  expect(knotted.knot.size).toBe(2);
  expect(knotted.status).toBe("regressed");
});

test("boundaries read Python too: absolute, relative and from-imports resolve to files; packages are not ours (NS-293)", async () => {
  const { pythonImportsOf, checkBoundary } = await import("./boundaries.ts");
  expect(pythonImportsOf('"""import nothing"""\nimport os, app.core as c  # import x\nfrom . import util\nfrom ..data import (\n  store,\n  Row as R,\n)\nfrom __future__ import annotations')).toEqual([
    { module: "os", names: [] },
    { module: "app.core", names: [] },
    { module: ".", names: ["util"] },
    { module: "..data", names: ["store", "Row"] },
    { module: "__future__", names: ["annotations"] },
  ]);

  put("src/app/__init__.py", "");
  put("src/app/web/__init__.py", "");
  put("src/app/web/views.py", "import requests\nfrom app.data import store\nfrom . import forms\n");
  put("src/app/web/forms.py", "from .views import render\n"); // a knot of two inside web
  put("src/app/data/__init__.py", "");
  put("src/app/data/store.py", "from ..web.views import render\nimport app.data.rows\n"); // data may not import web
  put("src/app/data/rows.py", "");
  const b = { language: "python", modules: { web: "src/app/web/**", data: "src/app/data/**" }, allow: { web: ["data"], data: [] } };
  const r = await checkBoundary(root, "py", b);
  expect(r.graph).toEqual({ web: { data: 1 }, data: { web: 1 } });
  // data → web is refused; web → data is allowed, but it closes a module cycle, so it is a violation too.
  expect(r.violations).toEqual(["src/app/data/store.py -> src/app/web/views.py", "src/app/web/views.py -> src/app/data/store.py"]);
  expect(r.moduleCycles).toHaveLength(1);
  expect(r.knot.size).toBe(3); // views → store → views, and views ↔ forms
  expect(r.edges).toBe(5); // requests is a package, not ours
  await expect(checkBoundary(root, "x", { ...b, language: "cobol" })).rejects.toThrow('no boundaries adapter for language "cobol"');
});

test("a file beside a layer's listed files that no layer lists is a warning naming the nearest layer, never a failure (NS-502)", async () => {
  const b: BoundaryConfig = { modules: { core: ["src/a.ts", "src/b.ts"], top: ["src/c.ts"] }, allow: { core: [], top: ["core"] }, ignore: ["**/*.test.ts"] };
  put("src/a.ts", `export const a = 1;`);
  put("src/b.ts", `export const b = 1;`);
  put("src/c.ts", `import { a } from "./a.ts";`);
  put("src/stray.ts", `import { a } from "./a.ts";`);
  put("src/stray.test.ts", `export {};`);
  put("elsewhere/free.ts", `export {};`);
  const r = await checkBoundary(root, "layers", b);
  expect(r.unassigned).toEqual([{ file: "src/stray.ts", nearest: "core" }]);
  expect(r.status).toBe("held");
  expect(renderBoundary(r)).toContain("src/stray.ts (nearest: core)");
  b.modules.top = ["src/c.ts", "src/stray.ts"];
  expect((await checkBoundary(root, "layers", b)).unassigned).toEqual([]);
});

test("--mermaid draws the module graph: bands, an allowed edge, a dotted red crossing, deterministic (NS-529)", async () => {
  const b: BoundaryConfig = { modules: { core: "src/core/**", app: "src/app/**", ui: "src/ui/**" }, allow: { core: [], app: ["core"], ui: ["app", "core"] }, baseline: "ratchets/m.json" };
  put("src/core/a.ts", `export const a = 1;`);
  put("src/app/b.ts", `import { a } from "../core/a.ts";`);
  put("src/app/c.ts", `import { a } from "../core/a.ts";\nimport { u } from "../ui/u.ts";`);
  put("src/ui/u.ts", `export const u = 1;`);
  const run = async () => mermaidBoundary(b, await checkBoundary(root, "m", b));
  const text = await run();
  expect(text.startsWith("flowchart TD")).toBe(true);
  expect(text).toContain('subgraph s_ui["layer 2: ui"]');
  expect(text).toContain('m_core["core<br/>1 file"]');
  expect(text).toContain('m_app -->|"2"| m_core');
  expect(text).toContain('m_app -.->|"1 ✗ new"| m_ui');
  expect(text).toContain("linkStyle 1 stroke:#d33");
  expect(await run()).toBe(text);
  // Baselined, the crossing stays dotted red but is no longer new.
  updateBaseline(root, b, await checkBoundary(root, "m", b), true);
  expect(await run()).toContain('-.->|"1 ✗"|');
});

test("a boundary says how much it leaves unjudged, and one that reads nothing has passed nothing (NS-754)", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const root = mkdtempSync(`${(await import("node:os")).tmpdir()}/hs-unjudged-`);
  try {
    mkdirSync(`${root}/src`);
    for (const [f, t] of [["a.ts", 'import "./b.ts";\nimport "./c.ts";\n'], ["b.ts", "export {};\n"], ["c.ts", "export {};\n"]] as const) writeFileSync(`${root}/src/${f}`, t);
    const r = await checkBoundary(root, "layers", { modules: { one: "src/a.ts", two: "src/b.ts" }, allow: { one: ["two"], two: [] } } as never);
    expect(r).toMatchObject({ edges: 2, unjudged: { imports: 1, files: 1 }, status: "held" });
    expect(renderBoundary(r)).toContain("2 imports, 1 of them not judged: 1 file is in no module");
    const none = await checkBoundary(root, "parts", { modules: { one: "src/a.ts" }, files: [] } as never);
    expect(renderBoundary(none)).toBe("· boundary parts: names parts and judges none (it reads no files)");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every file of hs is in a layer, so the layers judge every import; an unplaced file is named here (NS-754)", async () => {
  const here = join(import.meta.dir, "../../..");
  const layers = (Bun.TOML.parse(await Bun.file(join(here, ".haystack")).text()) as { boundary: { layers: BoundaryConfig } }).boundary.layers;
  const unplaced = [...new Bun.Glob("apps/haystack/src/**/*.ts").scanSync({ cwd: here })].filter((f) => !f.endsWith(".test.ts") && !moduleOf(f, layers.modules));
  expect(unplaced.sort()).toEqual([]);
  expect((await checkBoundary(here, "layers", layers)).unjudged).toEqual({ imports: 0, files: 0 });
  // The command surface is at the top: nothing under it may import it.
  expect(Object.entries(layers.allow ?? {}).filter(([, may]) => may.includes("commands"))).toEqual([]);
});


/** Five files in three layers, one of them read and importing nothing, and one beside them in no layer. */
function layers(): BoundaryConfig {
  put("src/run/tick.ts", `export const t = 1;`);
  put("src/play/hand.ts", `import { t } from "../run/tick.ts";`);
  put("src/play/deck.ts", `import { t } from "../run/tick.ts";`);
  put("src/world/map.ts", `import { t } from "../run/tick.ts";`);
  put("src/stray.ts", `import { t } from "./run/tick.ts";`);
  return { files: ["src/**/*.ts"], modules: { run: "src/run/**", play: "src/play/**", world: ["src/world/**", "data/**"] }, allow: { run: [], play: ["run"], world: ["run"] } };
}

test("a boundary counts the files it read apart from those that import, and lists each with its module (NS-792)", async () => {
  const b = layers();
  const r = await checkBoundary(root, "layers", b);
  expect(r.coverage).toEqual({ scanned: 5, assigned: 4, unassigned: 1, importing: 4, modules: { run: 1, play: 2, world: 1 } });
  expect(renderBoundary(r)).toContain("5 files read, 4 of them importing, 4 imports");
  expect(await placedFiles(root, b)).toEqual([
    { path: "src/play/deck.ts", module: "play" },
    { path: "src/play/hand.ts", module: "play" },
    { path: "src/run/tick.ts", module: "run" },
    { path: "src/stray.ts", module: null },
    { path: "src/world/map.ts", module: "world" },
  ]);
  // Nothing read is said as that; a count of zero is kept for a module that was looked for and has no file.
  const names = { ...b, files: [] };
  expect(mermaidBoundary(names, await checkBoundary(root, "names", names))).toContain('m_run["run<br/>not scanned"]');
  const wide = { ...b, modules: { ...b.modules, gone: "src/gone/**" } };
  expect(mermaidBoundary(wide, await checkBoundary(root, "wide", wide))).toContain('m_gone["gone<br/>0 files"]');
  // Files that import nothing were still judged.
  const alone = { files: ["src/run/*.ts"], modules: { run: "src/run/**" }, allow: { run: [] } };
  expect(renderBoundary(await checkBoundary(root, "alone", alone))).toContain("✓ boundary alone: 0 violations");
});

test("one forbidden import is told apart from the allowed ones it puts in a cycle, with a witness for each cycle (NS-793)", async () => {
  const b = layers();
  put("data/rules.json", "{}");
  put("src/run/probe.ts", `import "../play/hand.ts";\nimport "../../data/rules.json";`);
  const r = await checkBoundary(root, "layers", b);
  expect(r.status).toBe("regressed");
  expect(r.forbidden).toEqual(["src/run/probe.ts -> data/rules.json", "src/run/probe.ts -> src/play/hand.ts"]);
  expect(r.cycles).toEqual([
    { modules: ["run", "play", "run"], witness: ["src/run/probe.ts -> src/play/hand.ts", "src/play/deck.ts -> src/run/tick.ts"] },
    { modules: ["run", "world", "run"], witness: ["src/run/probe.ts -> data/rules.json", "src/world/map.ts -> src/run/tick.ts"] },
  ]);
  const text = renderBoundary(r);
  expect(text).toContain("  new, forbidden (fail):\n    src/run/probe.ts -> data/rules.json\n    src/run/probe.ts -> src/play/hand.ts\n");
  expect(text).toMatch(/new, allowed, but now part of a cycle above \(fail\): \d imports? \(--all lists them\)$/);
  expect(text).toContain("    play         → ↻ run 2");
  // A cycle that every allow list permits is a violation all the same, and says no import is forbidden.
  const free = await checkBoundary(root, "free", { ...b, allow: { run: ["play", "world"], play: ["run"], world: ["run"] } });
  expect(free.status).toBe("regressed");
  expect(free.forbidden).toEqual([]);
  expect(renderBoundary(free)).not.toContain("forbidden (fail)");
  expect(free.cycles).toHaveLength(1);
});

test("an import leads where bun takes it: a folder to its index, a JavaScript name to its TypeScript, a file before a folder of its name (NS-813)", async () => {
  put("a/main.ts", 'import "../b";\nimport "../b/one.js";\nimport "../b/two";\nimport "../b/view.jsx";\nimport "../b/old.js";\nimport "../b/worker.mjs";\nimport "../b/none";\n');
  for (const f of ["index.ts", "one.ts", "two.ts", "two/index.ts", "view.tsx", "old.js", "old.ts", "worker.mts"]) put(`b/${f}`, "export {};\n");
  const edges = await importGraph(root, { modules: { a: "a/**", b: "b/**" } });
  expect(edges.map((e) => e.to)).toEqual(["b/index.ts", "b/one.ts", "b/two.ts", "b/view.tsx", "b/old.js", "b/worker.mts", "b/none"]);
  // And that is where bun takes it.
  for (const [i, spec] of ["../b", "../b/one.js", "../b/two", "../b/view.jsx", "../b/old.js", "../b/worker.mjs"].entries()) expect(Bun.resolveSync(spec, realpathSync(join(root, "a")))).toBe(realpathSync(join(root, edges[i]!.to)));
});

test("where every file must be in a module, a new folder in none fails and is named; the baseline may hold what is there today (NS-866)", async () => {
  const b: BoundaryConfig = { modules: { core: "src/core/**", app: "src/app/**" }, allow: { core: [], app: ["core"] }, files: ["src/**/*.ts"], ignore: ["src/made/**"], baseline: "ratchets/complete.json" };
  put("src/core/a.ts", `export const a = 1;`);
  put("src/app/b.ts", `import { a } from "../core/a.ts";`);
  put("src/made/x.ts", `export {};`);
  for (const f of ["a", "b", "c", "d"]) put(`src/fresh/${f}.ts`, `import "../app/b.ts";`);
  const strays = (r: Awaited<ReturnType<typeof checkBoundary>>) => r.fresh.filter((v) => v.startsWith("src/fresh/"));
  expect((await checkBoundary(root, "m", b)).strays).toEqual([]);
  b.complete = true;
  await expect(checkBoundary(root, "m", { ...b, files: undefined })).rejects.toThrow("complete needs files");
  const r = await checkBoundary(root, "m", b);
  expect([r.status, strays(r).length, r.forbidden]).toEqual(["regressed", 4, []]);
  expect(renderBoundary(r)).toMatch(/0 forbidden, \d+ files in no module/);
  expect(renderBoundary(r)).toContain("    src/fresh/a.ts\n");
  updateBaseline(root, b, r, true);
  expect((await checkBoundary(root, "m", b)).status).toBe("held");
  put("src/fresh/e.ts", `export {};`);
  expect((await checkBoundary(root, "m", b)).fresh).toEqual(["src/fresh/e.ts is in no module"]);
});
