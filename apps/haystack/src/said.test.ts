// hs bug and hs feature (docs/design/2026-12-24-five-verbs.md): a sentence is an item, at once.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = new URL("./cli.ts", import.meta.url).pathname;
const made: string[] = [];
let root: string;
const rows = [
  "| A-1 | the hall lamp flickers whenever the door shuts | defect | open | P1 | lamp |",
  "| A-2 | the front door does not lock from inside | defect | open | P2 | door |",
  "| A-3 | the lamp switch sticks when it is cold | defect | closed | P2 | lamp |",
];
const register = (kinds = rows) => writeFileSync(join(root, "r.md"), `# R\n\n| ID | What | Kind | State | Pri | Capability |\n| --- | --- | --- | --- | --- | --- |\n${kinds.join("\n")}\n`);
const kept = () => readFileSync(join(root, "r.md"), "utf8").trimEnd().split("\n").slice(4 + rows.length);
const hs = (...a: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
beforeEach(() => {
  made.push((root = mkdtempSync(join(tmpdir(), "hs-said-"))));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
  register();
});
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("a sentence after hs bug or hs feature is an item at once, with the next free id; the likeliest parts are named and none is guessed", () => {
  const bug = hs("bug", "the", "bulb of the lamp is too bright");
  expect([bug.code, bug.out]).toEqual([0, expect.stringMatching(/^✓ A-4 filed: P2 defect in r\.md\n[\s\S]*hs set A-4 --capability lamp --apply[\s\S]*take it back: hs set A-4 --state wontfix/)]);
  expect(hs("feature", "dim the lamp", "--pri", "P1", "--capability", "lamp").out).toMatch(/^✓ A-5 filed: P1 feature in r\.md\n  take it back/);
  expect(hs("defect", "a stair creaks").out).toMatch(/^✓ A-6 filed: P2 defect/);
  expect(kept()).toEqual([
    "| A-4 | the bulb of the lamp is too bright | defect | open | P2 |  |",
    "| A-5 | dim the lamp | feature | open | P1 | lamp |",
    "| A-6 | a stair creaks | defect | open | P2 |  |",
  ]);
  // What is printed to take it back does so.
  expect(hs("register", "set", "A-6", "--state", "wontfix", "--reason", "an old house", "--apply").code).toBe(0);
  expect(kept()[2]).toContain("wontfix");
}, 60_000);

test("a list with no column for what hs fills in still takes the sentence, and hs says what is not kept; a value the user gave is refused as before", () => {
  writeFileSync(join(root, "r.md"), "| id | what | state |\n|---|---|---|\n| A-1 | one | open |\n");
  const bug = hs("bug", "the till sells half an apple");
  expect([bug.code, bug.out]).toEqual([0, expect.stringMatching(/^✓ A-2 filed: defect in r\.md\n  the list has no place for a priority, so it is not kept there/)]);
  expect(hs("bug", "a stair creaks", "--pri", "P1")).toMatchObject({ code: 2, err: expect.stringContaining("this table has no `pri` column") });
  expect(readFileSync(join(root, "r.md"), "utf8")).toEndWith("| A-1 | one | open |\n| A-2 | the till sells half an apple | open |\n");
  // A list with no place for a kind keeps a wish's as a tag, so that it is no defect (NS-1131).
  expect(hs("feature", "gift cards at the till")).toMatchObject({ code: 0, out: expect.stringMatching(/^✓ A-3 filed: feature in r\.md\n  the list has no place for a priority/) });
  expect(readFileSync(join(root, "r.md"), "utf8")).toEndWith("| A-3 | gift cards at the till #feature | open |\n");
  expect(hs("features", "list").out).toContain("A-3");
  expect(hs("defects", "list").out).not.toContain("A-3");
  writeFileSync(join(root, "r.md"), "# List\n\n- [ ] A-1 one\n");
  // A checklist line says its kind by a tag, so nothing of either is lost (NS-1105).
  expect(hs("bug", "a stair creaks")).toMatchObject({ code: 0, out: expect.stringMatching(/^✓ A-2 filed: P2 defect in r\.md\n  take it back: delete its line/) });
  expect(hs("feature", "gift cards at the till")).toMatchObject({ code: 0, out: expect.stringMatching(/^✓ A-3 filed: P2 feature in r\.md\n  take it back: delete its line/) });
  expect(readFileSync(join(root, "r.md"), "utf8")).toBe("# List\n\n- [ ] A-1 one\n- [ ] A-2 a stair creaks #defect P2\n- [ ] A-3 gift cards at the till P2\n");
  expect(hs("bug", "A stair creaks").out).toStartWith("· not filed: A-2 is open");
}, 60_000);

test("what an open item already says is not filed twice, unless asked; a closed one does not stand in the way, and saying nothing is refused", () => {
  const again = hs("bug", "hall lamp flickers when the door shuts");
  expect([again.code, again.out]).toEqual([1, expect.stringMatching(/^· not filed: A-1 is open and says nearly the same/)]);
  expect(JSON.parse(hs("bug", "hall lamp flickers when the door shuts", "--json").out)).toMatchObject({ filed: false, like: "A-1" });
  expect([hs("bug").code, kept()]).toEqual([2, []]);
  expect(JSON.parse(hs("bug", "--new", "hall lamp flickers when the door shuts", "--json").out)).toMatchObject({ filed: true, id: "A-4", capability: null, likely: ["lamp", "door"] });
  expect(hs("bug", "the lamp switch sticks when it is cold").out).toStartWith("✓ A-5 filed");
}, 60_000);

test("the same words are one item however few they are, and one that is closed is named", () => {
  expect(hs("bug", "till crashes").out).toStartWith("✓ A-4 filed");
  expect([hs("bug", "Till crashes!").out, kept().length]).toEqual([expect.stringMatching(/^· not filed: A-4 is open/), 1]);
  expect(hs("bug", "the lamp switch sticks when it is cold").out).toContain("A-3 said this before and is closed: hs show A-3");
}, 60_000);

test("what hs would have to guess at is refused by name, and nothing is filed", () => {
  writeFileSync(join(root, "map.md"), "# Map\n\n## I. House\n\n- `lamp` The lamp\n- `door` The door\n");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n[atlas]\nsource = "map.md"\n');
  expect(hs("bug", "it hums", "--capability", "lamps")).toMatchObject({ code: 2, err: expect.stringMatching(/not filed: capability "lamps" is not in the atlas[\s\S]*did you mean "lamp"/) });
  expect(hs("bug", "it hums", "--pri", "P9")).toMatchObject({ code: 2, err: expect.stringContaining("P9") });
  for (const flag of ["--pri", "--capability"]) expect(hs("bug", "it hums", flag)).toMatchObject({ code: 2, err: expect.stringContaining(`${flag} needs a value`) });
  expect(hs("bug", "--new flag does nothing")).toMatchObject({ code: 2, err: expect.stringContaining("put -- before words that begin with dashes") });
  expect(kept()).toEqual([]);
  expect(hs("bug", "--capability", "lamp", "--", "--new flag does nothing").code).toBe(0);
  expect(kept()).toEqual(["| A-4 | --new flag does nothing | defect | open | P2 | lamp |"]);
}, 60_000);

test("a register that calls a wish a requirement goes on doing so", () => {
  register([rows[0]!, rows[1]!, "| A-3 | a lamp in the cellar | requirement | open | P2 | lamp |"]);
  expect(JSON.parse(hs("feature", "a bell at the gate", "--json").out)).toMatchObject({ id: "A-4", kind: "requirement" });
}, 30_000);

test("one word is no sentence: hs defect list files nothing and names the list; --new files it all the same (NS-1127)", () => {
  expect(hs("defect", "list")).toMatchObject({ code: 2, err: expect.stringContaining("hs defects list shows those there are") });
  expect(hs("feature", "list")).toMatchObject({ code: 2, err: expect.stringContaining("hs features list") });
  expect(kept()).toEqual([]);
  expect(hs("bug", "--new", "flicker").out).toStartWith("✓ A-4 filed");
});
