// NS-783: a clone with no records is where hs proofs starts for everybody, and in S-33 it called no spec of an adopter proved after its first
// recording, while every test here passed: each had recorded a few files, twice. This one is of an adopter's size and shapes, recorded once.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { Marks } from "./marks.ts";
import { FILE, known, lookup, run } from "./proofs.ts";

setDefaultTimeout(120_000);
const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-first-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const file = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
const git = (...args: string[]) => expect(Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root }).exitCode).toBe(0);

const AREAS = 20;
const SPECS = 240;
const T = `import { expect, test } from "bun:test"; import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";`;
/** What the specs of a real adopter do, by turns; each is right to be proved when nothing changed. */
const SHAPES: ((n: number, a: number) => string)[] = [
  (n, a) => `import { f${a} } from "../../src/area${a}/index.ts"; test("a function", () => { expect(f${a}(${n})).toBe(${n + a}); });`,
  (_, a) => `test("lists a folder", () => { expect(readdirSync("data/area${a}").length).toBe(6); });`,
  (_, a) => `test("lists all below", () => { expect(readdirSync("data/area${a}", { recursive: true }).length).toBe(26); });`,
  (_, a) => `test("matches a pattern", () => { expect([...new Bun.Glob("data/area${a}/**/*.json").scanSync(".")].length).toBe(20); });`,
  (_, a) => `test("reads each", () => { for (const f of readdirSync("data/area${a}/set1")) expect(JSON.parse(readFileSync("data/area${a}/set1/" + f, "utf8")).area).toBe(${a}); });`,
  (_, a) => `test("looks below a file, and for what is not there", () => { expect([existsSync("data/area${a}/set1/0.json/x"), existsSync("data/none${a}")]).toEqual([false, false]); });`,
  (_, a) => `test("writes the same output again", () => { mkdirSync("dist/area${a}", { recursive: true }); writeFileSync("dist/area${a}/out.txt", "${a}"); expect(readdirSync("dist/area${a}")).toContain("out.txt"); });`,
  (n, a) => `test("lists the output a neighbour writes, and leaves the folder as it was", () => { writeFileSync("dist/area${a}/tmp${n}", ""); expect(readdirSync("dist/area${a}")).toContain("out.txt"); rmSync("dist/area${a}/tmp${n}"); expect(readFileSync("dist/area${a}/out.txt", "utf8")).toBe("${a}"); });`,
  (_, a) => `test("starts a program", () => { expect(Bun.spawnSync([process.execPath, "scripts/area${a}.ts"]).stdout.toString().trim()).toBe("${a + 1}"); });`,
  (_, a) => `import { kind } from "../../src/area${a}/both"; test("an import another file could mean", () => { expect(kind).toBe("ts"); });`,
];
const specs = Array.from({ length: SPECS }, (_, n) => `test/area${Math.floor(n / SHAPES.length) % AREAS}/s${n}.test.ts`);

test("a repository of an adopter's size, recorded for the first time and once, has nearly all its specs proved (NS-783)", async () => {
  file("package.json", `{ "name": "adopter" }`);
  file(".gitignore", "node_modules\n");
  for (let a = 0; a < AREAS; a++) {
    file(`src/area${a}/index.ts`, `import { add } from "../kit/add.ts";\nexport const f${a} = (n: number) => add(n, ${a});\n${Array.from({ length: 5 }, (_, i) => `export { v${i} } from "./part${i}.ts";\n`).join("")}`);
    for (let i = 0; i < 5; i++) file(`src/area${a}/part${i}.ts`, `export const v${i} = ${i};\n`);
    file(`src/area${a}/both.ts`, `export const kind = "ts";\n`), file(`src/area${a}/both.json`, `{ "kind": "json" }`);
    file(`scripts/area${a}.ts`, `import { f${a} } from "../src/area${a}/index.ts";\nconsole.log(f${a}(1));\n`);
    file(`dist/area${a}/out.txt`, String(a));
    file(`data/area${a}/about.txt`, "about");
    for (let s = 0; s < 5; s++) for (let i = 0; i < 4; i++) file(`data/area${a}/set${s}/${i}.json`, JSON.stringify({ area: a, i }));
  }
  file("src/kit/add.ts", "export const add = (a: number, b: number) => a + b;\n");
  specs.forEach((s, n) => file(s, `${T}\n${SHAPES[n % SHAPES.length]!(n, Math.floor(n / SHAPES.length) % AREAS)}\n`));
  git("init", "-q"), git("add", "."), git("commit", "-qm", "a repository");

  const ran = await run(root, specs, "first");
  expect([ran.failed, ran.skipped]).toEqual([[], 0]);
  const { specs: known } = await lookup(root);
  expect(known.length).toBe(SPECS);
  // All of them, today. Were one shape not provable, a tenth would go at once, which is what this is here to say.
  expect(known.filter((k) => k.state !== "proved").map((k) => `${k.spec}: ${k.why}`)).toEqual([]);

  // And the records are of use: one edit, and only what it concerns is due.
  file("src/area3/part2.ts", "export const v2 = 22;\n"), file("data/area4/set1/new.json", `{ "area": 4 }`);
  const due = (await lookup(root)).specs.filter((k) => k.state === "must run");
  expect(due.length).toBeGreaterThan(0);
  expect(due.map((k) => k.why).filter((w) => !/area[34]/.test(w!))).toEqual([]);
  expect(due.length).toBeLessThan(SPECS / 10);
});

test("records in the form before this one are read as they are, and the next run writes them in the new (NS-786)", async () => {
  const [now, before] = [join(root, ".git/haystack", FILE), join(root, ".git/haystack/proofs.json.gz")];
  const said = known(root).specs;
  const store = JSON.parse(Bun.zstdDecompressSync(readFileSync(now)).toString());
  for (const k of Object.values(store.specs) as { inputs: string | number[] }[]) k.inputs = Marks.read(k.inputs as string, store.inputs.length).places();
  writeFileSync(before, gzipSync(JSON.stringify({ ...store, version: 4 })));
  rmSync(now);
  expect(known(root).specs).toEqual(said);
  expect((await run(root, [specs[0]!], "second")).failed).toEqual([]);
  expect([existsSync(now), existsSync(before)]).toEqual([true, false]);
  expect(known(root).specs.map((k) => k.state)).toEqual(said.map((k) => k.state));
});
