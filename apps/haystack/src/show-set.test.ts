// hs show and hs set (NS-937): hs register show and set, at the front, and the item made last.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = new URL("./cli.ts", import.meta.url).pathname;
const made: string[] = [];
let root: string;
const HEAD = "# R\n\n| ID | What | Kind | State | Pri | Capability |\n| --- | --- | --- | --- | --- | --- |\n";
const row = (id: string, what: string) => `| ${id} | ${what} | defect | open | P2 | lamp |`;
const register = (...rows: string[]) => writeFileSync(join(root, "r.md"), `${HEAD}${rows.join("\n")}\n`);
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=a@b", "-c", "user.name=a", ...a], { cwd: root });
const commit = () => (git("add", "-A"), git("commit", "-qm", "c"));
const hs = (...a: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
beforeEach(() => {
  made.push((root = mkdtempSync(join(tmpdir(), "hs-show-"))));
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
});
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("hs show and hs set answer as hs register show and set do, with the same exits and the same dry run", () => {
  register(row("A-1", "one"), row("A-2", "two"));
  commit();
  expect(hs("show", "A-1", "A-2")).toEqual(hs("register", "show", "A-1", "A-2"));
  expect(hs("show", "A-9")).toMatchObject({ code: 1, err: expect.stringContaining("no item A-9") });
  expect(hs("set", "A-1", "--pri", "P1")).toEqual(hs("register", "set", "A-1", "--pri", "P1"));
  expect(readFileSync(join(root, "r.md"), "utf8")).toContain(row("A-1", "one"));
  expect(hs("set", "A-1", "--pri", "P1", "--apply").code).toBe(0);
  expect(readFileSync(join(root, "r.md"), "utf8")).toContain("| A-1 | one | defect | open | P1 |");
  expect(hs("set")).toMatchObject({ code: 2, err: expect.stringContaining("name what to change and how") });
  expect(hs("show", "--bogus")).toMatchObject({ code: 2, err: expect.stringContaining("does not take --bogus") });
}, 60_000);

test("hs show alone shows the item made last, and says which rule told it", () => {
  register(row("A-7", "old"));
  expect(hs("show")).toMatchObject({ code: 0, err: expect.stringContaining("A-7, the highest number") });
  commit();
  register(row("A-7", "old"), row("A-3", "came later"));
  expect(hs("show")).toMatchObject({ code: 0, out: expect.stringMatching(/^A-3 /), err: expect.stringContaining("A-3, the newest row not yet committed") });
  commit();
  expect(hs("show").err).toContain("A-3, added by the newest commit that added a row");
  // An edit of an older row is not a new one.
  register(row("A-7", "old, said again"), row("A-3", "came later"));
  expect(hs("show").err).toContain("A-3, added by");
  expect(JSON.parse(hs("show", "--json").out)).toMatchObject({ id: "A-3" });
}, 60_000);

test("where no item was ever made hs show says so and gives what hs stats shows", () => {
  register();
  const none = hs("show");
  expect(none).toMatchObject({ code: 0, err: expect.stringContaining("the register has no item yet") });
  expect(none.out).toStartWith("STATS");
}, 60_000);

test("hs show says what hs info says of a thing that is no item, and an id not there is still no item (NS-1042)", () => {
  register(row("A-1", "one"));
  writeFileSync(join(root, "bell.ts"), "export const bell = 1;\n");
  commit();
  for (const words of [["bell.ts"], ["file", "bell.ts"], ["pin"], ["pin", "--json"]]) {
    const shown = hs("show", ...words);
    expect(shown).toMatchObject({ code: 0, err: "" });
    const info = hs("info", ...words); // an answer in --json says the words it was asked in
    expect({ ...shown, out: shown.out.replace('"show pin"', '"info pin"') }).toEqual(info);
  }
  expect(hs("show", "bell.ts").out).toContain("bell.ts · a file");
  expect(hs("show", "A-9")).toMatchObject({ code: 1, out: "", err: "hs: no item A-9\n" });
  expect(hs("show", "nothing-of-the-kind")).toMatchObject({ code: 1, err: expect.stringContaining('is called "nothing-of-the-kind"') });
}, 60_000);

test("hs show S-1 is the sprint of that name, unless the register has an item so called", () => {
  register(row("A-1", "one"));
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n\n[sprint]\ndir = "docs/sprints"\n');
  mkdirSync(join(root, "docs/sprints"), { recursive: true });
  writeFileSync(join(root, "docs/sprints/S-1.md"), "# Sprint S-1: 2026-12-01 → 2026-12-14\n\n## Light\n\n- [ ] **A-1** P2 one\n");
  commit();
  expect(hs("show", "S-1")).toMatchObject({ code: 0, err: "", out: expect.stringContaining("S-1 · a sprint") });
  expect(hs("show", "S-1")).toEqual(hs("info", "S-1"));
  register(row("A-1", "one"), row("S-1", "an item"));
  expect(hs("show", "S-1").out).toMatch(/^S-1 .*an item/);
}, 60_000);

test("hs set writes a sprint's goal, and hs sprint, show and list say it (NS-1067)", () => {
  register(row("A-1", "one"));
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n\n[stream.lamps]\nwhere = "capability = lamp"\n');
  mkdirSync(join(root, "docs/sprints"), { recursive: true });
  const file = join(root, "docs/sprints/S-2.md");
  const body = "\nWhy, in prose.\n\n## lamps\n\n- [ ] **A-1** P2 defect: one\n\n## Retro\n\n**Goal: a word of the retro's.**\n";
  writeFileSync(file, `# Sprint S-2: 2020-01-01 → 2999-01-01\n${body}`);
  writeFileSync(join(root, "docs/sprints/S-1.md"), "# Sprint S-1: 2019-01-01 → 2019-01-02\n\n_Closed on 2019-01-02_\n\n## lamps\n");
  commit();
  const before = readFileSync(file, "utf8");
  expect(hs("sprint").out).not.toContain("retro's");
  expect(hs("set", "S-2", "--goal", "brighter  lamps")).toMatchObject({ code: 0, out: expect.stringContaining("+ **Goal: brighter lamps**") });
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(hs("set", "S-2", "--goal", "brighter lamps", "--apply")).toMatchObject({ code: 0, out: "set S-2 goal\n" });
  expect(readFileSync(file, "utf8")).toBe(`# Sprint S-2: 2020-01-01 → 2999-01-01\n\n**Goal: brighter lamps**\n${body}`);
  // Said again, with what a pattern would read as its own.
  expect(JSON.parse(hs("set", "s-2", "--goal", "$& lamps, $1 each", "--apply", "--json").out)).toMatchObject({ schema: 1, applied: true, id: "S-2", ids: ["S-2"], description: "set S-2 goal" });
  expect(readFileSync(file, "utf8")).toBe(`# Sprint S-2: 2020-01-01 → 2999-01-01\n\n**Goal: $& lamps, $1 each**\n${body}`);
  expect(hs("set", "S-2", "--goal", "$& lamps, $1 each", "--apply").out).toBe("S-2 says so already\n");
  expect(hs("sprint").out).toContain("\n  $& lamps, $1 each\n");
  expect(hs("show", "S-2").out).toContain("its goal: $& lamps, $1 each");
  expect(hs("list", "sprints", "--ids").out).toBe("S-2\nS-1\n");
  expect(hs("list", "items", "--where", "sprint (id = S-2)", "--ids").out).toBe("A-1\n");
}, 60_000);

test("hs set refuses what a thing has not, and says what it has (NS-1067)", () => {
  register(row("A-1", "one"));
  mkdirSync(join(root, "docs/sprints"), { recursive: true });
  writeFileSync(join(root, "docs/sprints/S-1.md"), "# Sprint S-1: 2019-01-01 → 2019-01-02\n\n_Closed on 2019-01-02_\n\n## lamps\n");
  commit();
  const said = (...a: string[]) => hs("set", ...a);
  expect(said("S-1", "--goal", "x")).toMatchObject({ code: 2, err: expect.stringContaining("S-1 closed on 2019-01-02") });
  expect(said("S-9", "--goal", "x")).toMatchObject({ code: 2, err: expect.stringContaining("no sprint S-9: the newest is S-1") });
  expect(said("S-1", "--pri", "P1")).toMatchObject({ code: 2, err: expect.stringContaining("--pri is no field of a sprint: --goal TEXT") });
  expect(said("S-1", "S-2", "--goal", "x")).toMatchObject({ code: 2, err: expect.stringContaining("one sprint at a time") });
  expect(said("A-1", "--goal", "x")).toMatchObject({ code: 2, err: expect.stringContaining("--goal is no field of an item") });
  // A register may write its own ids so.
  register(row("S-1", "an item"));
  expect(said("S-1", "--pri", "P1")).toMatchObject({ code: 0, out: expect.stringContaining("| S-1 | an item | defect | open | P1 |") });
}, 60_000);
