import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { known, run } from "./proofs.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "data-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const T = 'import { expect, test } from "bun:test";\n';
const spec = (name: string, imports: string, body: string) => put(`${name}.test.ts`, `${T}${imports}test("a", () => ${body});\n`);
const SPECS = ["names", "wild", "counts", "opens"].map((s) => `${s}.test.ts`);
const why = () => Object.fromEntries(known(root, SPECS).specs.map((k) => [k.spec.replace(".test.ts", ""), k.state === "must run" ? k.why : k.state]));
const all = { names: "proved", wild: "proved", counts: "proved", opens: "proved" };
/** With a file's text changed, then as it was. */
const changed = async <X>(path: string, from: string, to: string, then: () => X | Promise<X>): Promise<X> => {
  const was = readFileSync(join(root, path), "utf8");
  expect(was).toContain(from);
  put(path, was.replace(from, () => to));
  try {
    return await then();
  } finally {
    put(path, was);
  }
};

beforeAll(async () => {
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  // Every spec loads the whole engine, and its data with it, before its first test.
  put("bunfig.toml", '[test]\npreload = ["./boot.ts"]\n');
  put("boot.ts", 'import "./src/rooms.ts";\nimport "./src/wild.ts";\n');
  put("data/rooms.json", '{ "why": "told to people", "rooms": ["hall", "cellar"] }\n');
  put("data/wild.kyrt", "a wood\na fen\n");
  put("src/rooms.ts", 'import data from "../data/rooms.json";\nexport class Rooms {\n  static all = data.rooms.map((r) => r.toUpperCase());\n  static names() { return Rooms.all.join(); }\n  static count(xs: unknown[]) { return xs.length; }\n}\n');
  put("src/wild.ts", 'import text from "../data/wild.kyrt" with { type: "text" };\nexport class Wild {\n  static lines() { return text.trim().split("\\n").length; }\n}\n');
  const rooms = 'import { Rooms } from "./src/rooms.ts";\n';
  spec("names", rooms, 'expect(Rooms.names()).toStartWith("HALL")');
  spec("wild", 'import { Wild } from "./src/wild.ts";\n', "expect(Wild.lines()).toBe(2)");
  spec("counts", rooms, "expect(Rooms.count([1])).toBe(1)");
  spec("opens", 'import { readFileSync } from "node:fs";\n', 'expect(readFileSync("data/rooms.json", "utf8")).toContain("hall")');
  await Bun.sleep(5); // what is written before the run is older than it
  await run(root, SPECS, "r1");
  expect(why()).toEqual(all);
});

test("a changed data file unproves the specs that ran code naming what was made of it, and those that open it, though every spec loaded it (NS-967)", async () => {
  expect(await changed("data/rooms.json", "cellar", "loft", why)).toEqual({ ...all, names: "changed: data/rooms.json (all, in src/rooms.ts)", opens: "changed: data/rooms.json" });
  expect(await changed("data/wild.kyrt", "a fen", "a bog", why)).toEqual({ ...all, wild: "changed: data/wild.kyrt (text, in src/wild.ts)" });
  expect(why()).toEqual(all);
});

test("one spec that loads it is due though none ran code that names it, until a run has shown that it still loads", async () => {
  const only = ["counts.test.ts"];
  const says = () => known(root, only).specs[0]!;
  await changed("data/rooms.json", "cellar", "loft", async () => {
    expect(says()).toMatchObject({ state: "must run", why: "changed: data/rooms.json, which something must still load" });
    await run(root, ["names.test.ts"], "r2");
    expect(says().state).toBe("proved");
  });
  // Data that stops the engine from loading fails in every spec, and the one that is due says so.
  await changed("data/rooms.json", '"rooms"', '"halls"', async () => {
    expect(says().state).toBe("must run");
    expect((await run(root, only, "r3")).failed).toEqual(only);
  });
});
