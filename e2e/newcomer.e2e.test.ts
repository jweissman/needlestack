// The first ten minutes of somebody who has never seen hs, in a repository that has nothing of it (NS-1098). Every other fixture is set up already, and so
// nobody saw that a promise written where the README says was read by nothing, and that hs verify passed when it was broken.
import { afterAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "hs-newcomer-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const at = (path: string) => join(root, path);
const env = { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1", HAYSTACK_RUNNER: "local:newcomer" };
const hs = (...args: string[]) => {
  const r = Bun.spawnSync([join(import.meta.dir, "../bin/hs"), ...args], { cwd: root, env, stdin: "ignore" });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd: root });

test("a promise tied to a test holds from the first minute, and is missed when the test goes (NS-1098)", () => {
  mkdirSync(at("test"));
  writeFileSync(at("package.json"), '{ "name": "shop", "scripts": { "test": "bun test" } }\n');
  writeFileSync(at("test/basket.test.ts"), 'import { expect, test } from "bun:test";\ntest("half a fruit is refused", () => expect(1).toBe(1));\n');
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "a shop");

  // What it will do comes first, in words; what it worked out of each task stands in the file and not on the screen (NS-1103).
  const plan = hs("init");
  expect(plan.out).toStartWith("hs init sets up ");
  expect(plan.out).toContain("docs/atlas.md, a new page");
  expect(plan.out).not.toMatch(/^(permissions|effects)_/m);
  expect(hs("init", "--apply").code).toBe(0);
  expect(readFileSync(at(".haystack"), "utf8")).toContain("permissions_inferred");
  expect(hs("verify").code).toBe(0); // the example on the new page is not taken for a promise

  appendFileSync(at("docs/atlas.md"), "\n- `basket` The basket\n  - pin: only whole fruit is sold → test/basket.test.ts › half a fruit is refused\n");
  expect(hs("verify")).toMatchObject({ code: 0, out: expect.stringContaining("pins: 1 by reference") });
  expect(hs("check")).toMatchObject({ code: 0, out: expect.stringContaining("1 of 1 proved") });

  writeFileSync(at("test/basket.test.ts"), 'import { expect, test } from "bun:test";\ntest("whole fruit only", () => expect(1).toBe(1));\n');
  expect(hs("verify")).toMatchObject({ code: 1, out: expect.stringContaining("only whole fruit is sold") });

  // A map that nothing declares is said, and not passed over.
  const settings = readFileSync(at(".haystack"), "utf8");
  writeFileSync(at(".haystack"), settings.replace(/\[atlas\]\nsource = .*\n/, ""));
  expect(hs("verify")).toMatchObject({ code: 1, out: expect.stringContaining('nothing reads the promise written here: add [atlas] source = "docs/atlas.md" to .haystack') });
}, 60_000);

test("each word that hs help sends a reader to is explained", () => {
  for (const word of ["ideas", "pin", "ratchet", "gate"]) expect({ word, ...hs("help", word) }).toMatchObject({ word, code: 0 });
  expect(hs("help", "pin").out).toContain("a claim bound to the test that proves it");
}, 60_000);

test("a to-do list that hs cannot follow is named by hs init, with what would make it readable; numbered, it is read (NS-1102)", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-todo-"));
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, "../bin/hs"), ...args], { cwd: root, stdin: "ignore" }).stdout.toString();
  writeFileSync(join(root, "TODO.md"), "# To do\n\n- [ ] Take the windows off\n- [x] Two coats\n- [ ] Say the price\n");
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  expect(run("init")).toContain("not read    TODO.md: 2 open tasks have no id to call them by");
  expect(run("next")).toStartWith("nothing is filed yet: hs feature ");
  writeFileSync(join(root, "TODO.md"), "# To do\n\n- [ ] T-1 Take the windows off\n- [x] T-2 Two coats\n- [ ] T-3 Say the price\n");
  expect(run("init")).toMatch(/your list +TODO\.md\n/);
  run("init", "--apply");
  expect(run("register", "--state", "open")).toMatch(/T-1[\s\S]*T-3[\s\S]*2 items/);
  expect(readFileSync(join(root, "docs/atlas.md"), "utf8")).toContain("- pin:"); // boxes name no area, so the promises need a page
  expect(run("feature", "Say how many tins")).toContain("take it back: delete its line in TODO.md"); // a box holds no reason, and hs set would refuse one
  // Pages with next to nothing on them say what is so, and what would put something there (NS-1100).
  expect(run("atlas")).toContain("nothing on the map yet: docs/atlas.md names nothing the product does");
  run("pins");
  expect(run("stats")).toContain("none run yet: hs verify"); // a look at no pins is not a pass
  const features = run("features");
  expect(features).toContain("2 with no priority");
  expect(features).not.toContain("at least 0");
  expect(run("notes")).toContain('no notes yet: hs note -m "…" keeps one');
  rmSync(root, { recursive: true, force: true });
});
