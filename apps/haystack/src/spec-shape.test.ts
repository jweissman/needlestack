import { expect, test } from "bun:test";
import { Session } from "node:inspector/promises";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeOf, ranIn, readersOf, shapeOf } from "./spec-shape.ts";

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

test("the word this in a text is not the keyword (NS-968)", () => {
  const base = 'export class Words {\n  static frame = new Set(["ask", "this"]);\n  static has(w: string) { return Words.frame.has(w); }\n}\n';
  const c = changeOf(shape(base), shape(base.replace('"ask"', '"ask", "thing"')));
  expect([c.all, [...c.fns]]).toEqual([undefined, ["/class Words/static has"]]);
});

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
  for (const [from, to] of [["open = 9", "open = 10"], ["extends Place", "extends Spot"]] as const) {
    const c = change(from, to);
    expect([from, c.all]).toEqual([from, "something outside its functions"]);
  }
  expect(change('"./helper.ts"', '"./other.ts"').all).toBe("what helper is imported from");
  // Two texts that differ only in the blanks inside a string are two texts.
  const spaced = BASE.replace("limit = 3", 'limit = helper("a b")');
  expect(change("a b", "a  b", spaced).all).toBeDefined();
});

test("a constant whose value runs nothing concerns whoever names it, and not all who loaded the module (NS-776)", () => {
  // Nothing names it: new, changed or gone, it reaches nobody.
  expect(change("limit = 3", "limit = 4")).toEqual(none);
  expect(change("const limit = 3;\n", "")).toEqual(none);
  expect(change("const limit", "const words = { a: [1, `b`], c: (x: number) => x, [helper()]: -1 };\nconst limit")).toMatchObject({ all: "something outside its functions" }); // a computed key is made
  expect(change("const limit", "const words = { a: [1, `b`], c: (x: number) => x, d: -1 };\nconst limit")).toEqual(none);
  // Named in functions here, it is a change to those: a new one too, which can hide a global of its name.
  const used = BASE.replace("reduce((a, b) => a + b, 0)", "reduce((a, b) => a + b, limit)");
  expect(change("limit = 3", "limit = 4", used)).toEqual({ ...none, fns: ["/total"] });
  expect(change("const limit", "const Object = {};\nconst limit")).toEqual({ ...none, fns: ["get size"] });
  // Named as the module loads, it concerns all who loaded it. Exported, a new one is told by its name, as a function is; one there before can be read without it.
  expect(change("limit = 3", "limit = 4", `${BASE}helper(limit);\n`).all).toBe("limit, which code that did not change names");
  expect(change("const limit", "export const least = 1;\nconst limit")).toEqual({ ...none, members: ["const export least = 1"] });
  expect(change("limit = 3", "limit = 4", BASE.replace("const limit", "export const limit")).all).toBe("the value of limit, which it exports");
  // One that runs something or can be set again is the module's own.
  for (const to of ["const limit = helper()", "let limit = 3", "const { limit } = { limit: 3 }", "const limit = { get x() { return 1; }, ...helper() }"]) expect([to, change("const limit = 3", to).all]).toEqual([to, "something outside its functions"]);
  // bun prints neighbours as one statement: one that runs something is as it was, whatever stands beside it.
  const beside = BASE.replace("const limit", "const made = helper();\nconst limit");
  expect(change("const made", "const less = 2;\nconst made", beside)).toEqual(none);
  expect(change("limit = 3", "limit = 4", beside)).toEqual(none);
  expect(change("helper()", "helper(1)", beside).all).toBeDefined();
  // A function kept in one is compared as any function is.
  const arrow = BASE.replace("limit = 3", "limit = (n: number) => n + 1");
  expect(change("n + 1", "n + 2", arrow)).toEqual({ ...none, fns: ["/limit"] });
});

test("a static whose value runs nothing is told by its class's name, as a static method is (NS-776)", () => {
  const plain = BASE.replace(" extends Place", "").replace("super();", "").replace("static open = 9;", "static open = 9;\n  static made = new WeakMap;\n  static kinds = new Set(['a']);");
  // Only `of` asks for it, by the class's name; the others ran as they were.
  const asks = plain.replace("return new Shop(name)", "return Shop.open > 1 ? new Shop(name) : this.of(name)");
  const reach = (from: string, to: string, text = asks) => {
    const c = changeOf(shape(text), shape(text.replace(from, () => to)));
    return { all: c.all, fns: [...c.fns].map((k) => k.replace("/class Shop/", "")).sort(), by: (others: string) => c.members.some((m) => readersOf(m, shapeOf(others, "other.ts")).length > 0) };
  };
  const open = reach("open = 9", "open = 10");
  expect(open).toMatchObject({ all: undefined, fns: ["static of"] });
  expect(open.by("total(open)")).toBe(false);
  for (const names of ["Shop.open", "Shop[key]", "class Stall extends Shop {}"]) expect([names, open.by(names)]).toEqual([names, true]);
  // The class held by another name, or by none, takes its statics along.
  for (const held of ["import { Shop as S } from './shop'", "[Shop, Bar].map((c) => c.open)", "const S = Shop;", "export default Shop;", "Object.values(Shop)"]) expect([held, open.by(held)]).toEqual([held, true]);
  for (const plainly of ["import { Shop, Bar } from './shop'", "export { Shop };", "x instanceof Shop && new Shop(1)", "Shop.of(1)"]) expect([plainly, open.by(plainly)]).toEqual([plainly, false]);
  expect(reach("open = 9", "open = 10", asks.replace("[left].map", "[this.constructor.open].map"))).toMatchObject({ all: undefined, fns: ["sell", "static of"] }); // it names it, so it is changed
  expect(reach("open = 9", "open = 10", asks.replace("[left].map", "Object.values(this.constructor).map"))).toMatchObject({ all: undefined, fns: ["sell", "static of"] }); // handed on by what ran it
  expect(reach("open = 9", "open = 10", asks.replace("  get size()", "  static self() { return list(this); }\n  get size()"))).toMatchObject({ all: undefined, fns: ["static of", "static self"] });
  // Its own method taken from it and given back to it is read as any method is; a class of the same name elsewhere is another class.
  expect(reach("open = 9", "open = 10", asks.replace("  get size()", "  static self() { return this.of.bind(this, 1); }\n  get size()")).fns).toEqual(["static of"]);
  expect([open.by("class Shop {} list(Shop.open);"), open.by("class Shop {} list(a.Shop.open);")]).toEqual([false, true]);
  const added = reach("static open", "static shut = { at: 17 };\n  static open");
  expect([added.all, added.fns, added.by("Shop.of()")]).toEqual([undefined, [], false]);
  const gone = reach("  static made = new WeakMap;\n", "");
  expect([gone.all, gone.fns, gone.by("Shop.of()")]).toEqual([undefined, [], false]);
  expect(reach("new Set(['a'])", "new Set(['a', 'b'])").all).toBeUndefined();
  // As the module loads, by a parent, by code of the repository's own that runs, or with a name of the module's: it is the module's.
  expect(reach("open = 9", "open = 10", `${asks}helper(Shop.open);\n`).all).toBe("open, which code that did not change names");
  for (const [from, to, text] of [["open = 9", "open = 10", BASE], ["new Set(['a'])", "new Set(helper())", asks], ["open = 9", "open = helper()", asks], ["new Set(['a'])", "new Set(['b'])", `${asks}class Set {}\n`]] as const) expect([to, reach(from, to, text).all]).toEqual([to, "something outside its functions"]);
});

test("a name is used where code reads it, and not where a word of prose, a path or a declaration has it (NS-776)", () => {
  const added = changeOf(shape(BASE), shape(BASE.replace("  get size()", "  held() { return 1; }\n  get size()"))).members[0]!;
  const by = (others: string) => readersOf(added, shapeOf(others, "other.ts"));
  for (const no of ["const said = 'what is held here';", "const css = `.held { color: red }`;", "import a from './held'; a();", "class A { held = 1; other() {} }", "class A { held() {} }"]) expect([no, by(no)]).toEqual([no, []]);
  for (const loads of ["a.held();", "const { held } = a;", "a['held']();", "a[`held`]();", "for (const k of ['held']) a[k]();", "class A { static b = a.held(); }", "const t = { held: 1 };", "import { held as h } from './shop';", "@a.held class A {}"]) expect([loads, by(loads)]).toEqual([loads, "loading"]);
  for (const [text, fn] of [["function f() { return a.held(); }", "/f"], ["const f = (a) => a?.held;", "/f"], ["class A { b = a.held; constructor() {} }", "/class A/constructor"], ["class A { b() { return ({ held }) => held; } }", "/class A/b/=>"]] as const) expect([text, by(text)]).toEqual([text, [fn]]);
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

test("an added member concerns the code that names it, or that could reach it through a parent, and says which code that is", () => {
  const plain = BASE.replace(" extends Place", "").replace("super();", "");
  const added = (text: string, method: string) => {
    const c = changeOf(shape(text), shape(text.replace("  get size()", `  ${method}\n  get size()`)));
    return { ...c, by: (others: string) => readersOf(c.members[0]!, shapeOf(others, "other.ts")) };
  };
  const fixed = added(plain, "static cheap() { return 1; }");
  expect(fixed.by("const x = cheap(1)")).toEqual([]); // a class with no parent: only Shop.cheap is it
  for (const names of ["Shop.cheap()", "Shop?.cheap()", "Shop[name]()", "class Stall extends Shop {}"]) expect([names, fixed.by(names)]).toEqual([names, "loading"]);
  expect(fixed.by("BookShop.cheap()")).toEqual([]);
  // Inside functions, it is those that must have run (NS-776).
  expect(fixed.by("import { Shop } from './shop'; export class Mall { visit() { return [1].map(() => Shop.cheap()); } leave() { return new Shop('x'); } }")).toEqual(["/class Mall/visit/=>"]);
  expect([...added(plain.replace("return new Shop(name)", "return this.cheap()"), "static cheap() { return 1; }").fns]).toEqual(["/class Shop/static of"]);
  // An instance's method may answer a call written against its interface, and a static under a parent may hide the parent's.
  expect(added(plain, "cheap() { return 1; }").by("thing.cheap?.()")).toBe("loading");
  expect(added(BASE, "static cheap() { return 1; }").by("Place.cheap()")).toBe("loading");
  expect(added(BASE, "static cheap() { return 1; }").by("nothing.of(it)")).toEqual([]);
  // What declares a member of that name elsewhere does not call it, a list of imports is no use of it, and one the language calls needs no name.
  expect(added(plain, "cheap() { return 1; }").by("class Market { cheap() { return 2; } }")).toEqual([]);
  const mean = changeOf(shape(BASE), shape(`${BASE}export function mean() { return 0; }\n`)).members[0]!;
  expect(readersOf(mean, shapeOf("import { mean } from './shop'; export const f = () => mean();", "other.ts"))).toEqual(["/f"]);
  expect(readersOf(mean, shapeOf("import { mean as m } from './shop'; export const f = () => m();", "other.ts"))).toBe("loading");
  expect(added(plain, "toJSON() { return 1; }").all).toBe("toJSON, which code that did not change names");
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

const LISTS = `import { Other } from "./other.ts";
import { log } from "./log.ts";
const base = ["x", ...Other.names];
export class Lists {
  static plain = [1];
  static all = [...base, "a"];
  static wide = this.these("one", "two");
  static size = this.all.length + 1;
  static one() { return Lists.all; }
  static two() { return this.wide; }
  static three(n: number) { return n; }
  private static these(...names: string[]) { return names.map((name) => ({ name, of: this[name].bind(this) })); }
  private static noted(x: unknown) { log.push(x); return x; }
  private static counted(x: string) { let n = 0; for (const c of x) n += c.length; return n; }
}
`;
const remade = (from: string, to: string, base = LISTS) => {
  expect(base).toContain(from);
  const c = changeOf(shapeOf(base, "lists.ts"), shapeOf(base.replace(from, () => to), "lists.ts"));
  return c.all ?? c.made.map((m) => m.name).sort();
};

test("a value that only puts others together is told by its name, whether it changed, came or went (NS-969)", () => {
  expect(remade('"a"];', '"a", "b"];')).toEqual(["all"]);
  expect(remade('"x", ', "")).toEqual(["base"]);
  expect(remade('"one", "two"', '"two"')).toEqual(["wide"]);
  expect(remade("length + 1", "length + 2")).toEqual(["size"]);
  expect(remade("  static size = this.all.length + 1;\n", "")).toEqual(["size"]);
  for (const v of ["new RegExp(`${base.join(\"|\")}`, 'u')", "new Map(Object.entries(Other.names).filter(([k]) => k !== 'x'))", "Other.list.map((x) => x.id).toSorted()", "{ [this.plain[0]]: Other.at, f: () => log(1) }"])
    expect([v, remade("  static size", `  static more = ${v};\n  static size`)]).toEqual([v, ["more"]]);
});

test("a plain value that another is made of is followed too, and one that code reads as the module loads is not (NS-969)", () => {
  const more = LISTS.replace("static plain = [1];", 'static plain = [1];\n  static twice = [...this.plain, 2];');
  expect(remade("[1]", "[3]", more)).toEqual(["plain"]);
  expect(remade("[1]", "[3]", `${more}log.push(Lists.plain);\n`)).toBe("plain, which code that did not change names");
});

test("a value whose making may do more, or that stands elsewhere among the others, concerns all who loaded the module (NS-969)", () => {
  const all = "something outside its functions";
  // It runs other code, changes something, or takes a method that is not known.
  for (const v of ["Other.make('x')", "log('x')", "new Other(1)", "this.noted(1)", "this.counted('ab')", "this.missing(1)", "[1].map((x) => log(x))", "[1].map(log.push)()", "base.push('y')", "[...base].sort()", "(log.n = 1)", "log.n++", "delete log.n", "log`x`", "Other.map((x) => x)", "[1].map(async (x) => x)", "import('./x.ts')", "class {}"])
    expect([v, remade("  static size", `  static more = ${v};\n  static size`)]).toEqual([v, all]);
  // Handed to one that runs it, a function's body counts as the value's own.
  expect(remade('[...base, "a"]', "[...base].filter((x) => (log.n = 1))")).toBe(all);
  // Each may be made of those before it.
  expect(remade('  static all = [...base, "a"];\n  static wide = this.these("one", "two");\n', '  static wide = this.these("one", "two");\n  static all = [...base, "a"];\n')).toBe(all);
  // A class of the module's own by a built-in's name is no built-in; what is exported can be had without its name; a child class hands its statics on.
  expect(remade("  static size", "  static more = new Set([Other.at]);\n  static size", `${LISTS}class Set {}\n`)).toBe(all);
  expect(remade('["x", ', '["y", ', LISTS.replace("const base", "export const base"))).toBe(all);
  expect(remade('"a"];', '"a", "b"];', LISTS.replace("class Lists", "class Lists extends Other"))).toBe(all);
});
