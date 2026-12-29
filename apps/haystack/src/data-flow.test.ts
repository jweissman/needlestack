import { expect, test } from "bun:test";
import { flowOf, type Loaded } from "./data-flow.ts";
import { shapeOf } from "./spec-shape.ts";

const loaded = (path: string, text: string): Loaded => ({ path, text, shape: () => shapeOf(text, path) });
/** What a change to data/rooms.json reaches in each module, functions by their last names. */
const flow = (files: Record<string, string>) => {
  const { importers, reached } = flowOf("data/rooms.json", Object.entries(files).map(([p, t]) => loaded(p, t)));
  const said = [...reached].map(([m, by]) => [m.path, typeof by === "string" ? "all" : [...by.keys()].map((k) => k.replace("/class ", "").replace(/^.*\/(?=[^/]*\/=>)/, "").split("/").at(-1)!).sort()]);
  return { importers: [...importers].map((m) => m.path).sort(), reached: Object.fromEntries(said) };
};
const IMPORT = 'import text from "../data/rooms.json";\n';

test("a changed data file reaches the functions that name its import, and nothing else of the module (NS-967)", () => {
  expect(flow({
    "src/a.ts": `${IMPORT}export class A {\n  static one() { return text.one; }\n  static two() { return 2; }\n}\nexport function three() { return text; }\n`,
    "src/b.ts": 'import text from "../data/other.json";\nexport const b = () => text;\n',
    "src/deep/c.ts": `${IMPORT}export const c = () => text;\n`, // another file of that name
  })).toEqual({ importers: ["src/a.ts"], reached: { "src/a.ts": ["static one", "three"] } });
});

test("it goes on through the statics and constants made of it as the module loads, there and in other modules", () => {
  const a = `${IMPORT}const kept = Object.freeze(text);\nexport class A {\n  static rooms = parse(text.rooms.map((r) => r.id));\n  static first = this.rooms[0];\n  static names() { return this.rooms; }\n  static top() { return A.first; }\n  static held() { return kept; }\n  static none() { return 0; }\n}\nfunction parse(x: unknown[]) { return x; }\n`;
  expect(flow({
    "src/a.ts": a,
    "src/b.ts": 'import { A } from "./a.ts";\nexport class B {\n  static mine = new Set(A.rooms);\n  static has(x: string) { return B.mine.has(x); }\n  static other() { return A.none(); }\n}\n',
    "src/c.ts": 'import { B } from "./b.ts";\nexport const c = () => B.mine;\nexport const d = () => B.other();\n',
  })).toEqual({ importers: ["src/a.ts"], reached: { "src/a.ts": ["static held", "static names", "static top"], "src/b.ts": ["static has"], "src/c.ts": ["c"] } });
});

test("a method called import asks for no file", () => {
  const table = 'export class Table {\n  import(from: Table) { return from; }\n  all(x: Table) { return this.import(x); }\n}\n';
  expect(flow({ "src/a.ts": `${IMPORT}export const a = () => text;\n`, "src/table.ts": table })).toEqual({ importers: ["src/a.ts"], reached: { "src/a.ts": ["a"] } });
});

test("a road that is not followed reaches whoever loaded the module", () => {
  for (const text of [
    `${IMPORT}install(text);\n`, // done as it loads
    `${IMPORT}export { text };\n`,
    'export { default as text } from "../data/rooms.json";\n',
    'export const read = async () => import("../data/rooms.json");\n',
    'export const read = async (n: string) => import(`../data/${n}`);\n',
    'const text = require("../data/rooms.json");\nexport const b = () => text;\n',
    'import "../data/rooms.json";\n',
    'import text from "#data/rooms.json";\nexport { text as rooms };\n', // an alias may mean this file
    `${IMPORT}export const rooms = parse(text);\nexport const b = () => rooms;\n`, // whoever takes the module whole has it, and names nothing
    `${IMPORT}export class A extends Of(text) {}\n`,
    `${IMPORT}export class A { static done = install(text); static b() { return 1; } }\n`, // read by nobody: made for what making it does
    `${IMPORT}export class A { static rooms = parse(text); }\nregister(A);\n`,
  ]) expect([text, flow({ "src/a.ts": text })]).toEqual([text, { importers: ["src/a.ts"], reached: { "src/a.ts": "all" } }]);
  // One that cannot be read may hold anything.
  const lost: Loaded = { path: "src/a.ts", text: "import(unknown)", shape: () => undefined };
  expect(flowOf("data/rooms.json", [lost]).reached.get(lost)).toBeDefined();
});

test("a change to a list that code makes goes on through what only puts values together, and to all who loaded a module that does more with it (NS-969)", () => {
  const files = (more: string) => ({
    "src/a.ts": 'export class A {\n  static all = ["a", ...B.some];\n  static one() { return A.all; }\n  static two() { return 2; }\n}\n',
    "src/b.ts": `import { A } from "./a.ts";\nexport class C {\n  static mine = ${more};\n  static has() { return C.mine; }\n  static not() { return 0; }\n}\n`,
  });
  const from = (all: Record<string, string>) => {
    const modules = Object.entries(all).map(([p, t]) => loaded(p, t));
    const m = { ...modules[0]!.shape()!.made.values().next().value!.member, was: true };
    return Object.fromEntries([...flowOf([{ m, home: "src/a.ts" }], modules).reached].map(([at, by]) => [at.path, typeof by === "string" ? "all" : [...by.keys()].map((k) => k.split("/").at(-1)!)]));
  };
  expect(from(files("new Set(A.all)"))).toEqual({ "src/a.ts": ["static one"], "src/b.ts": ["static has"] });
  expect(from(files("Caches.make(A.all)"))).toEqual({ "src/a.ts": ["static one"], "src/b.ts": "all" });
  expect(from(files("Caches.make(() => A.all.length)"))).toEqual({ "src/a.ts": ["static one"], "src/b.ts": ["=>"] });
  // Nobody has it, and making it does nothing else.
  expect(from({ "src/a.ts": 'export class A {\n  static all = ["a", ...B.some];\n}\n' })).toEqual({});
});
