import { expect, test } from "bun:test";
import { Session } from "node:inspector/promises";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeOf, mentions, ranIn, shapeOf, unchangedText } from "./spec-shape.ts";

const BASE = `import { helper } from "./helper.ts";
import type { T } from "./types.ts";
/** A shop. */
export class Shop extends Place {
  static open = 9;
  private stock: Record<string, number> = {};
  constructor(readonly name: string) { super(); }
  static of(name: string): Shop { return new Shop(name); }
  sell(what: string, n = 1): number {
    const left = (this.stock[what] ?? 0) - n;
    return [left].map((x) => Math.max(0, x))[0]!;
  }
  get size() { return Object.keys(this.stock).length; }
}
export function total(xs: number[]) { return xs.reduce((a, b) => a + b, 0); }
const limit = 3;
`;
const shape = (text: string) => shapeOf(text, "shop.ts");
const change = (from: string, to: string, base = BASE) => {
  expect(base).toContain(from);
  const [old, now] = [shape(base), shape(base.replace(from, () => to))];
  const c = changeOf(old, now);
  return { all: c.all, fns: [...c.fns].map((k) => k.replace("/class Shop/", "")).sort(), members: c.members.map((m) => m.key.replace("/Shop.", "")) };
};
const none = { all: undefined, fns: [], members: [] };

test("types and comments change nothing (NS-677)", () => {
  expect(change("/** A shop. */", "// Another word for it.")).toEqual(none);
  expect(change("n = 1): number", "n: number = 1): number | undefined")).toEqual(none);
  expect(change("import type { T }", "import type { T, U }")).toEqual(none);
});

test("a changed body, default or inner function changes the function that holds it, and no other", () => {
  expect(change("?? 0) - n", "?? 0) + n")).toEqual({ ...none, fns: ["sell"] });
  expect(change("n = 1", "n = 2")).toEqual({ ...none, fns: ["sell"] });
  expect(change("Math.max(0, x)", "Math.max(1, x)")).toEqual({ ...none, fns: ["sell/=>"] });
  expect(change("a + b", "a - b")).toEqual({ ...none, fns: ["/total/=>"] });
  expect(change("super();", "super(); this.stock = {};")).toEqual({ ...none, fns: ["constructor"] });
  expect(change("Object.keys(this.stock).length", "0")).toEqual({ ...none, fns: ["get size"] });
});

test("anything outside a function concerns everyone who loaded the module", () => {
  for (const [from, to] of [["open = 9", "open = 10"], ["limit = 3", "limit = 4"], ["extends Place", "extends Spot"]] as const) {
    const c = change(from, to);
    expect([from, c.all]).toEqual([from, "something outside its functions"]);
  }
  expect(change('"./helper.ts"', '"./other.ts"').all).toBe("what helper is imported from");
  // Two texts that differ only in the blanks inside a string are two texts.
  const spaced = BASE.replace("limit = 3", 'limit = "a b"');
  expect(change("a b", "a  b", spaced).all).toBeDefined();
});

test("an object's fields are its constructor's, where the class writes one", () => {
  const made = { ...none, fns: ["constructor"] };
  expect(change("stock: Record<string, number> = {}", 'stock: Record<string, number> = { "a  b": 1 }')).toEqual(made);
  expect(change("constructor(readonly name", "constructor(readonly called")).toEqual(made);
  expect(change("  constructor(", "  digest = '';\n  constructor(")).toEqual(made);
  expect(change("private stock", "static stock").all).toBeDefined();
  const bare = BASE.replace("  constructor(readonly name: string) { super(); }\n", "");
  expect(change("stock: Record<string, number> = {}", "stock: Record<string, number> = { a: 1 }", bare).all).toBeDefined();
});

test("a method, function or import added or removed is reported by name, and changes no function by itself", () => {
  expect(change("  get size()", "  static cheap() { return 1; }\n  get size()")).toEqual({ ...none, members: ["static cheap"] });
  expect(change("export function total", "export function mean() { return 0; }\nexport function total")).toEqual({ ...none, members: ["function export mean"] });
  expect(change("import type", 'import { more } from "./more.ts";\nimport type')).toEqual(none);
  expect(change("  get size() { return Object.keys(this.stock).length; }\n", "")).toEqual({ all: undefined, fns: ["get size"], members: ["get size"] });
});

test("an added member matters when code that did not change names it, or could reach it through a parent", () => {
  const plain = BASE.replace(" extends Place", "").replace("super();", "");
  const added = (text: string, method: string) => {
    const old = shape(text);
    const c = changeOf(old, shape(text.replace("  get size()", `  ${method}\n  get size()`)));
    return (others: string) => mentions(c.members[0]!, others, unchangedText(old, c));
  };
  const fixed = added(plain, "static cheap() { return 1; }");
  expect(fixed("const x = cheap(1)")).toBe(false); // a class with no parent: only Shop.cheap is it
  expect(fixed("Shop.cheap()")).toBe(true);
  expect(fixed("Shop?.cheap()")).toBe(true);
  expect(fixed("Shop[name]()")).toBe(true);
  expect(fixed("class Stall extends Shop {}")).toBe(true);
  expect(fixed("BookShop.cheap()")).toBe(false);
  expect(added(plain.replace("return new Shop(name)", "return this.cheap()"), "static cheap() { return 1; }")("")).toBe(true);
  // An instance's method may answer a call written against its interface, and a static under a parent may hide the parent's.
  expect(added(plain, "cheap() { return 1; }")("thing.cheap?.()")).toBe(true);
  expect(added(BASE, "static cheap() { return 1; }")("Place.cheap()")).toBe(true);
  expect(added(BASE, "static cheap() { return 1; }")("nothing of it")).toBe(false);
});

test("a function that did not change but holds one that did is as it was; one that moved is too", () => {
  const moved = BASE.replace(/  static of[^\n]*\n/, "").replace("  get size()", "  static of(name: string): Shop { return new Shop(name); }\n  get size()");
  const c = changeOf(shape(BASE), shape(moved));
  expect([c.all, [...c.fns], c.members]).toEqual([undefined, [], []]);
});

test("what bun says ran lines up with the text, imports or none, and what does not line up is not known", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-shape-"));
  try {
    writeFileSync(join(dir, "helper.ts"), "export const helper = () => 1;\n");
    writeFileSync(join(dir, "types.ts"), "export type T = 1;\n");
    const body = BASE.replace(" extends Place", "").replace("super();", "");
    for (const [name, text] of [["with", body], ["without", body.replace(/^import .*\n/gm, "")]] as const) {
      writeFileSync(join(dir, `${name}.ts`), text);
      const s = new Session();
      s.connect();
      await s.post("Profiler.enable");
      await s.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
      const m = await import(join(dir, `${name}.ts`));
      m.Shop.of("a").sell("b");
      const all = (await s.post("Profiler.takePreciseCoverage")) as unknown as { result: { url: string; functions: { ranges: { endOffset: number; startOffset: number; count: number }[] }[] }[] };
      s.disconnect();
      const f = all.result.find((r) => r.url.endsWith(`/${name}.ts`))!.functions.map((x) => x.ranges[0]!).filter((r) => r.startOffset > 0);
      const ends = f.filter((r) => r.count).map((r) => r.endOffset);
      const last = Math.max(...f.map((r) => r.endOffset));
      const ran = ranIn(shapeOf(text, "x.ts"), last, ends);
      expect([...ran!].map((k) => k.replace("/class Shop/", "")).sort()).toEqual(["constructor", "sell", "sell/=>", "static of"]);
      expect(ranIn(shapeOf(text.replace("Math.max(0, x)", "Math.max(0, x, 0)"), "x.ts"), last, ends)).toBeUndefined();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
