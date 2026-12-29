import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeclaredTests } from "./declared-tests.ts";
import { declaredTests } from "./pins.ts";

const repo = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-declared-")));
  Bun.spawnSync(["git", "init", "--quiet"], { cwd: root });
  return root;
};
const asked = (root: string, text: string) => {
  let reads = 0;
  const kept = new DeclaredTests(root);
  const said = kept.of(text, (t) => (reads++, declaredTests(t)));
  kept.keep();
  return { said, reads };
};

test("the tests a text declares are read from it once, and are the same when they are not (NS-974)", () => {
  const root = repo();
  const text = `describe("a", () => { test("one", () => {}); test.skip("__proto__", () => {}); });\ntest.todo("two \\"quoted\\"");\n`;
  const first = asked(root, text);
  expect(first).toEqual({ said: declaredTests(text), reads: 1 });
  expect(first.said.size).toBe(3);
  expect(asked(root, text)).toEqual({ said: declaredTests(text), reads: 0 });
  const other = `${text}test("three", () => {});\n`;
  expect(asked(root, other)).toEqual({ said: declaredTests(other), reads: 1 });
  expect(asked(root, text).reads).toBe(0); // the text as it was is still known, as another lane has it
  expect(asked(root, "").said.size).toBe(0);
});

test("a store that another hs wrote, or that cannot be read, is not believed (NS-974)", () => {
  const root = repo();
  const text = `test("one", () => {});\n`;
  asked(root, text);
  const file = join(root, ".git/haystack/declared-tests.json");
  const good = JSON.parse(readFileSync(file, "utf8"));
  for (const bad of [JSON.stringify({ ...good, rules: "another" }), JSON.stringify({ ...good, version: 2 }), "{", ""]) {
    writeFileSync(file, bad);
    expect(asked(root, text)).toEqual({ said: declaredTests(text), reads: 1 });
  }
});
