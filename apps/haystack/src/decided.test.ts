// hs decide "…" (docs/design/2026-12-24-five-verbs.md): a decision nobody had asked about is a record of its own.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nameOf } from "./commands/workflow/_decided.ts";

const CLI = new URL("./cli.ts", import.meta.url).pathname;
let root: string;
const hs = (...a: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-decided-"));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
  writeFileSync(join(root, "r.md"), "| ID | What | Kind | State | Pri |\n| --- | --- | --- | --- | --- |\n| A-1 | which metal the lamps are | defect | open | P1 |\n");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a sentence after hs decide is a record in the log of decisions, shown first and written with --apply", () => {
  const typed = ["decide", "The lamps are brass", "--because", "Tin rusts in the hall.", "--settles", "A-1"];
  const dry = hs(...typed);
  expect([dry.code, dry.out]).toEqual([0, expect.stringMatching(/^dry run: a new record, docs\/decisions\/\d{4}-\d\d-\d\d-lamps-brass\.md\n[\s\S]*re-run with --apply/)]);
  expect(existsSync(join(root, "docs"))).toBe(false);
  const { path } = JSON.parse(hs(...typed, "--apply", "--json").out);
  expect(readFileSync(join(root, path), "utf8")).toMatch(/^# The lamps are brass\n\n\d{4}-\d\d-\d\d\. Settles A-1\.\n\n## Decision\n\nThe lamps are brass\.\n\n## Why\n\nTin rusts in the hall\.\n$/);
  expect(hs("decisions").out).toContain("The lamps are brass");
  // What it settles is settled: the item is closed, and the record is why.
  expect(readFileSync(join(root, "r.md"), "utf8")).toMatch(new RegExp(`\\| A-1 \\| which metal the lamps are \\| defect \\| closed \\([0-9-]+\\): settled by ${path} `));
  expect(hs("decide", "The hinges are iron", "--settles", "A-1", "--apply")).toMatchObject({ code: 2, err: expect.stringContaining("it is closed already") });
  // The same decision is not written twice. Another that would have the same name is, beside the first; and one without a reason says so.
  expect(hs("decide", "the lamps are brass", "--apply")).toMatchObject({ code: 1, out: expect.stringContaining(`not written: decided on`) });
  expect(hs("decide", "Lamps: it shall be brass", "--apply").out).toMatch(/lamps-brass-2\.md[\s\S]*does not say why/);
}, 60_000);

test("what is typed stays words: no heading of its own, a name that a folder can hold, and no flag that lost its value", () => {
  const said = `Lamps ${"supercalifragilisticexpialidocious ".repeat(9)}`;
  const { path } = JSON.parse(hs("decide", said, "--because", "one\n\n## Decision\n\ntwo", "--apply", "--json").out);
  expect(path.length).toBeLessThan(120);
  expect(readFileSync(join(root, path), "utf8").match(/^## .*$/gm)).toEqual(["## Decision", "## Why"]);
  for (const flag of ["--because", "--settles"]) expect(hs("decide", "the doors are oak", flag)).toMatchObject({ code: 2, err: expect.stringContaining(`${flag} needs a value`) });
}, 60_000);

test("a word that is no open question, a ruling on none and an item that is not there are refused, and nothing is written", () => {
  const before = hs("decisions", "--json").out;
  expect(hs("decide", "D9")).toMatchObject({ code: 2, err: expect.stringContaining("no open question D9") });
  expect(hs("decide", "the lamps are tin", "--ruling", "yes", "--apply").code).toBe(2);
  expect(hs("decide", "the lamps are tin", "--settles", "A-9", "--apply")).toMatchObject({ code: 2, err: expect.stringContaining("no item has that id") });
  expect(JSON.parse(hs("decisions", "--json").out).decisions).toEqual(JSON.parse(before).decisions);
}, 60_000);

test("a record is named by the words that carry something", () => {
  expect(nameOf("We keep the landing queue, and use it for real")).toBe("keep-landing-queue-use-real");
  expect(nameOf("Café à la carte")).toBe("cafe-la-carte");
  expect(nameOf("the")).toBe("");
});
