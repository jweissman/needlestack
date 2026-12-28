import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { known, run } from "./proofs.ts";

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
let root = "";
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const edit = (path: string, from: string, to: string) => {
  const was = readFileSync(join(root, path), "utf8");
  expect(was).toContain(from);
  put(path, was.replace(from, () => to));
};
const T = 'import { expect, test } from "bun:test";\n';
const SPECS = ["buys.test.ts", "sells.test.ts", "counts.test.ts"];
/** Whether each spec must run, and why. */
const why = () => Object.fromEntries(known(root, SPECS).specs.map((k) => [k.spec.replace(".test.ts", ""), k.state === "must run" ? k.why : k.state]));
const all = { buys: "proved", sells: "proved", counts: "proved" };

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "reach-")));
  roots.push(root);
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  // Every spec loads the whole engine before its first test, as Kyrie's do.
  put("bunfig.toml", '[test]\npreload = ["./boot.ts"]\n');
  put("boot.ts", 'import "./src/shop.ts";\nimport "./src/tax.ts";\n');
  put("src/tax.ts", "export class Tax {\n  static kept = new Map<number, number>();\n  static on(n: number) { let t = Tax.kept.get(n); if (t === undefined) Tax.kept.set(n, (t = Tax.reckoned(n))); return t; }\n  static reckoned(n: number) { return n * Tax.rate(); }\n  static rate() { return 0; }\n}\n");
  put("src/shop.ts", 'import { Tax } from "./tax.ts";\n/** A shop. */\nexport class Shop {\n  static start = 10;\n  static buy(n: number) { return Shop.start + n; }\n  static sell(n: number) { return Shop.start - n - Tax.on(n); }\n  static count(xs: number[]): number { return xs.length; }\n}\n');
  const use = 'import { Shop } from "./src/shop.ts";\n';
  put("buys.test.ts", `${T}${use}test("a", () => expect(Shop.buy(1)).toBe(11));\n`);
  put("sells.test.ts", `${T}${use}test("a", () => expect(Shop.sell(1)).toBe(9));\n`);
  put("counts.test.ts", `${T}${use}test("a", () => expect(Shop.count([1])).toBe(1));\n`);
  await Bun.sleep(5); // what is written before the run is older than it
  await run(root, SPECS, "r1");
  expect(why()).toEqual(all);
});

test("a changed function unproves the specs that ran it and no other, though every spec loaded its module (NS-677)", () => {
  edit("src/shop.ts", "Shop.start + n", "Shop.start + n + 0");
  expect(why()).toEqual({ ...all, buys: "changed: src/shop.ts (static buy)" });
  edit("src/shop.ts", "Shop.start + n + 0", "Shop.start + n");
  expect(why()).toEqual(all);
  // Reached through another function, in another module.
  edit("src/tax.ts", "return 0", "return 0.5");
  expect(why()).toEqual({ ...all, sells: "changed: src/tax.ts (static rate)" });
});

test("a comment or a type unproves nothing, a plain value the specs that ran code naming it, and what runs as a module loads every spec that loaded it", () => {
  edit("src/shop.ts", "/** A shop. */", "/** A shop of any kind. */");
  edit("src/shop.ts", "xs: number[]): number", "xs: readonly number[]): number | undefined");
  expect(why()).toEqual(all);
  edit("src/shop.ts", "start = 10", "start = 11");
  expect(why()).toEqual({ ...all, buys: "changed: src/shop.ts (static buy)", sells: "changed: src/shop.ts (static sell)" });
  edit("src/shop.ts", "start = 11", "start = Number(10)");
  expect(why()).toEqual({ buys: "changed: src/shop.ts", sells: "changed: src/shop.ts", counts: "changed: src/shop.ts" });
});

test("a method nobody names yet unproves nothing; one that unchanged code already names unproves them all", () => {
  edit("src/shop.ts", "  static count", "  static spare() { return 1; }\n  static count");
  expect(why()).toEqual(all);
  put("src/tax.ts", readFileSync(join(root, "src/tax.ts"), "utf8").replace("  static rate()", "  /** Shop.spare is not named here, only in words. */\n  static rate()"));
  expect(why()).toEqual(all);
  edit("src/tax.ts", "kept = new Map<number, number>()", "kept = new Map<number, number>([[0, (globalThis as any).Shop?.spare?.() ?? 0]])");
  expect(Object.values(why())).toEqual(Array(3).fill("changed: src/tax.ts"));
});

test("a removed module, or one whose old text is gone, unproves every spec that loaded it", () => {
  rmSync(join(root, ".git/haystack/proof-texts.db"));
  edit("src/shop.ts", "Shop.start + n", "Shop.start + n + 0");
  expect(Object.values(why())).toEqual(Array(3).fill("changed: src/shop.ts"));
  rmSync(join(root, "src/shop.ts"));
  expect(Object.values(why())).toEqual(Array(3).fill("changed: src/shop.ts"));
});

test("a shared run proves a spec again, and learns what it newly calls (NS-678)", async () => {
  edit("src/shop.ts", "static count(xs: number[]): number { return xs.length; }", "static count(xs: number[]): number { return Shop.each(xs); }\n  static each(xs: number[]) { return xs.length; }");
  expect(why()).toEqual({ ...all, counts: "changed: src/shop.ts (static count)" });
  await Bun.sleep(5);
  expect(await run(root, ["counts.test.ts"], "r2", { shared: true })).toMatchObject({ failed: [] });
  expect(why()).toEqual(all);
  // The function it calls since is its concern now; what it ran before still is.
  edit("src/shop.ts", "return xs.length", "return xs.length + 0");
  expect(why()).toEqual({ ...all, counts: "changed: src/shop.ts (static each)" });
  edit("src/shop.ts", "return xs.length + 0", "return xs.length");
  edit("src/shop.ts", "Shop.each(xs)", "Shop.each(xs) + 0");
  expect(why()).toEqual({ ...all, counts: "changed: src/shop.ts (static count)" });
});

test("in a shared run a spec keeps what another's cache hid from it, and one that fails is not proved", async () => {
  put("again.test.ts", `${T}import { Shop } from "./src/shop.ts";\ntest("a", () => expect(Shop.sell(1)).toBe(9));\n`);
  await Bun.sleep(5);
  await run(root, ["again.test.ts"], "r2");
  // Both sell one: the second is answered from Tax.kept and never reckons the tax itself.
  await run(root, ["sells.test.ts", "again.test.ts", "buys.test.ts"], "r3", { shared: true, workers: 1 });
  edit("src/tax.ts", "return n * Tax.rate()", "return n * Tax.rate() + 0");
  expect(known(root, ["again.test.ts", "sells.test.ts", "buys.test.ts"]).specs.map((k) => [k.spec, k.state])).toEqual([["again.test.ts", "must run"], ["buys.test.ts", "proved"], ["sells.test.ts", "must run"]]);
  edit("src/tax.ts", "return 0;", "return 1;");
  await Bun.sleep(5);
  const r = await run(root, ["sells.test.ts", "buys.test.ts"], "r4", { shared: true, workers: 1 });
  expect(r.failed).toEqual(["sells.test.ts"]);
  expect(why()).toEqual({ ...all, sells: "failed" });
});

test("a shared run makes no record of a spec that has none", async () => {
  put("new.test.ts", `${T}test("a", () => expect(1).toBe(1));\n`);
  await Bun.sleep(5);
  expect(await run(root, ["new.test.ts"], "r2", { shared: true })).toMatchObject({ failed: [] });
  expect(known(root, ["new.test.ts"]).specs[0]).toMatchObject({ state: "must run", why: "no recorded run" });
});

test("a spec that writes a file again as it was leaves its neighbours' records whole; one that changes it does not", async () => {
  put("made.json", "{}");
  put("buys.test.ts", `${T}import { writeFileSync } from "node:fs";\ntest("a", () => writeFileSync("made.json", "{}"));\n`);
  put("sells.test.ts", `${T}import made from "./made.json";\ntest("a", () => expect(made).toBeDefined());\n`);
  await Bun.sleep(5);
  await run(root, SPECS, "r2");
  expect(why()).toEqual(all);
  edit("buys.test.ts", 'json", "{}"', 'json", "[]"');
  await run(root, SPECS, "r3");
  expect(why()).toEqual({ ...all, sells: "made.json changed while it ran" });
});

test("a tool's cache in node_modules/.cache is no input: the sources it is made from are", async () => {
  put("sells.test.ts", `${T}import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";\ntest("a", () => {\n  const text = readFileSync("made.txt", "utf8"), at = "node_modules/.cache/parse", kept = \`\${at}/\${Bun.hash(text)}\`;\n  if (!existsSync(kept)) { mkdirSync(at, { recursive: true }); writeFileSync(kept, text.trim()); }\n  expect(readFileSync(kept, "utf8")).toBe("a");\n});\n`);
  put("made.txt", "a\n");
  await Bun.sleep(5);
  await run(root, SPECS, "r2");
  expect(why()).toEqual(all);
  rmSync(join(root, "node_modules/.cache"), { recursive: true });
  expect(why()).toEqual(all);
  put("made.txt", "b\n");
  expect(why()).toEqual({ ...all, sells: "changed: made.txt" });
});

test("once a file that is not code has changed, the code that changed is named and counted, not looked into (NS-732)", async () => {
  put("sells.test.ts", `${T}import { readFileSync } from "node:fs";\nimport { Shop } from "./src/shop.ts";\ntest("a", () => { expect(readFileSync("made.txt", "utf8")).toBe("a\\n"); expect(Shop.sell(1)).toBe(9); });\n`);
  put("made.txt", "a\n");
  await Bun.sleep(5);
  await run(root, SPECS, "r2");
  edit("src/shop.ts", "return xs.length", "return xs.length + 0");
  expect(why()).toEqual({ ...all, counts: "changed: src/shop.ts (static count)" });
  put("made.txt", "b\n");
  expect(why()).toEqual({ ...all, counts: "changed: src/shop.ts (static count)", sells: "changed: made.txt and 1 more" });
});

test("a file's place is told from its folder's, resolved once: the same answer for a link, a linked folder and a moved one (NS-970)", async () => {
  put("real/a.txt", "a");
  put("other/a.txt", "a");
  symlinkSync("real", join(root, "led"));
  symlinkSync("../real/a.txt", join(root, "other/link.txt"));
  put("stats.test.ts", `${T}import { statSync } from "node:fs";\ntest("a", () => expect(["real/a.txt", "led/a.txt", "other/link.txt", "."].map((p) => statSync(p).mode > 0)).not.toContain(false));\n`);
  await Bun.sleep(5);
  await run(root, ["stats.test.ts"], "r1");
  const says = () => known(root, ["stats.test.ts"]).specs[0]!;
  expect(says().state).toBe("proved");
  rmSync(join(root, "led"));
  symlinkSync("other", join(root, "led")); // the same words, reached in another place
  expect(says()).toMatchObject({ state: "must run", why: "changed: led/a.txt" });
});

test("a question asked again is answered from what was kept, until a file, a record or the question is another (NS-971)", async () => {
  const file = join(root, ".git/haystack/proof-answers.json");
  const answers = () => Object.values((JSON.parse(readFileSync(file, "utf8")) as { answers: Record<string, [{ why?: string; state: string }, number][]> }).answers);
  edit("src/shop.ts", "Shop.start + n", "Shop.start + n + 0");
  const first = known(root, SPECS);
  const had = answers().length;
  const again = known(root, SPECS);
  expect(again.specs).toEqual(first.specs);
  expect(SPECS.map(again.tests)).toEqual(SPECS.map(first.tests));
  expect(answers()).toHaveLength(had); // nothing was judged
  // It is the kept one that is told, and only for this very question.
  writeFileSync(file, readFileSync(file, "utf8").replaceAll("src/shop.ts (static buy)", "as kept"));
  expect(why().buys).toBe("changed: as kept");
  expect(known(root, ["buys.test.ts"]).specs[0]!.why).toBe("changed: src/shop.ts (static buy)");
  // A file moves, and one comes back; then a record.
  edit("src/tax.ts", "return 0", "return 0.5");
  expect(why()).toEqual({ ...all, buys: "changed: src/shop.ts (static buy)", sells: "changed: src/tax.ts (static rate)" });
  edit("src/tax.ts", "return 0.5", "return 0");
  expect(why().sells).toBe("proved");
  await Bun.sleep(5);
  await run(root, ["buys.test.ts"], "r2");
  expect(why()).toEqual(all);
  // What cannot be read is no answer.
  writeFileSync(file, "{");
  expect(why()).toEqual(all);
  rmSync(join(root, "buys.test.ts"));
  expect(why().buys).toBe("there is no such file");
});
