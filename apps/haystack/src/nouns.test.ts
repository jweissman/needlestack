// hs defects and hs features (NS-938): one facet of the register, listed one a line and counted.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = new URL("./cli.ts", import.meta.url).pathname;
const made: string[] = [];
let root: string;
const HEAD = "# R\n\n| ID | What | Kind | State | Pri | Capability |\n| --- | --- | --- | --- | --- | --- |\n";
const rows = [
  "| A-1 | the lamp flickers | defect | open | P1 | lamp |",
  "| A-2 | the door sticks | friction | open |  |  |",
  "| A-3 | a dimmer | requirement | open | P2 | lamp |",
  "| A-4 | the switch hums | defect | fixed | P2 | lamp |",
  "| A-5 | a timer | feature | held | P3 | lamp |",
  "| A-6 | tidy the wiring | debt | open | P3 | lamp |",
];
const register = (list = rows) => writeFileSync(join(root, "r.md"), `${HEAD}${list.join("\n")}\n`);
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=a@b", "-c", "user.name=a", ...a], { cwd: root });
const hs = (...a: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const ids = (out: string) => out.split("\n").filter(Boolean).map((l) => l.split(/\s+/)[0]);
beforeEach(() => {
  made.push((root = mkdtempSync(join(tmpdir(), "hs-nouns-"))));
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
});
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("a piped list is one item a line and nothing else: open ones, unless asked for more", () => {
  register();
  const open = hs("defects", "list");
  expect([open.code, open.out]).toEqual([0, "A-1 P1  open   lamp the lamp flickers\nA-2 -   open   -    the door sticks\n"]);
  expect(ids(hs("features", "list").out)).toEqual(["A-3"]);
  expect(ids(hs("defects", "ls", "--all").out)).toEqual(["A-1", "A-2", "A-4"]);
  expect(ids(hs("defects", "list", "--state", "fixed").out)).toEqual(["A-4"]);
  expect(ids(hs("features", "list", "--state", "held").out)).toEqual(["A-5"]);
  expect(ids(hs("defects", "list", "--pri", "p1", "--capability", "lamp").out)).toEqual(["A-1"]);
  expect(hs("defects", "list", "--ids").out).toBe("A-1\nA-2\n");
  expect(hs("defects", "--ids")).toMatchObject({ code: 2, err: expect.stringContaining("--ids works with hs defects list") });
  expect(JSON.parse(hs("features", "list", "--json").out).items.map((i: { id: string }) => i.id)).toEqual(["A-3"]);
  // Nothing matches: nothing on stdout, so that wc counts 0, and why on stderr.
  expect(hs("defects", "list", "--pri", "P3")).toMatchObject({ code: 0, out: "", err: expect.stringContaining("no defect matches") });
}, 60_000);

test("a value the register does not have is refused by name, never answered with nothing", () => {
  register();
  for (const [flag, value] of [["--state", "opne"], ["--pri", "P9"], ["--capability", "lmap"]]) {
    const r = hs("defects", "list", flag!, value!);
    expect([r.code, r.out]).toEqual([2, ""]);
    expect(r.err).toContain(`${flag} ${value}`);
  }
  expect(hs("defects", "list", "--kind", "defect")).toMatchObject({ code: 2, err: expect.stringContaining("does not take --kind") });
  expect(hs("defects", "lsit")).toMatchObject({ code: 2, err: expect.stringContaining('does not take "lsit"') });
}, 60_000);

test("count says open, held and closed, by priority, and what was filed and closed lately, with what git has not seen yet", () => {
  register();
  expect(hs("defects", "count").out).toContain("not known: git has no history");
  git("add", "-A");
  git("commit", "-qm", "c");
  register([...rows, "| A-7 | the bulb is loose | defect | open | P2 | lamp |"]);
  const got = JSON.parse(hs("defects", "count", "--json").out);
  expect(got).toMatchObject({ total: 4, open: 3, held: 0, closed: 1, by_pri: { P1: 1, P2: 1, none: 1 }, week: { filed: 1, closed: 0 } });
  const bare = hs("defects").out;
  expect(bare).toStartWith("DEFECTS");
  expect(bare).toContain("hs defects list");
  expect(hs("defects", "count").out).not.toContain("hs defects list");
}, 60_000);

test("an empty register says how to file the first, and hs help keeps the definition", () => {
  register([]);
  expect(hs("features").out).toContain('no feature in the register yet: hs feature "what it should do"');
  expect(hs("features", "list")).toMatchObject({ code: 0, out: "" });
  expect(hs("help", "defects").out).toStartWith("defect — something that is wrong");
  expect(hs("help", "features").out).toContain("hs features list");
}, 60_000);
