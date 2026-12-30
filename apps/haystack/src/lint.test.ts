import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeHaystackConfig, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { type Atlas, withProvided } from "./atlas.ts";
import { lint, renderLint } from "./lint.ts";
import { misnamed } from "./pins.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-lint-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

// A mature register: history with the priorities of its day, a consolidated table, narrative states.
const HISTORY = `| id | what | status | pri |
|---|---|---|---|
| OR-1 | Open and unranked | open | someday |
${Array.from({ length: 6 }, (_, k) => `| OR-${k + 2} | Old ${k} | fixed: proved long ago | high |`).join("\n")}
| PG-1 | Page bug, kept here since the merge | _open_: being looked at | P2 |
| SS-1 | Sound bug, kept here too | closed | P3 |
| OR-9 | Open and ranked | open (2026-12-01): acceptance: one test | P1 |
| OR-10 | Open and ranked | open | P1 |
| OR-11 | Open and ranked | open | P1 |
| OR-12 | Open and ranked | open | P1 |
| OR-13 | Open and ranked | open | P1 |
`;

test("lint on history: priority is checked only where it still ranks; legal prefixes are not typos", async () => {
  writeFileSync(join(root, "bugs.md"), HISTORY);
  const plain = await lint(root, { register: { sources: ["bugs.md"] } });
  expect(plain.errors).toEqual([]);
  expect(plain.warnings.map((w) => `${w.rule} ${w.message.split(" ")[0]}`)).toEqual(["id-prefix PG-1", "id-prefix SS-1", "priority-format OR-1"]);
  // A consolidated table says which prefixes belong; only the open, unranked item is left.
  const legal = await lint(root, { register: { sources: ["bugs.md"], prefixes: ["PG", "SS"] } });
  expect(legal.warnings.map((w) => w.rule)).toEqual(["priority-format"]);
});

test("the human view groups a repeated warning; JSON keeps every one", async () => {
  const rows = Array.from({ length: 8 }, (_, k) => `| A-${k} | Open ${k} | open | soon |`).join("\n");
  writeFileSync(join(root, "r.md"), `| id | what | status | pri |\n|---|---|---|---|\n${rows}\n`);
  const r = await lint(root, { register: { sources: ["r.md"] } });
  expect(r.warnings).toHaveLength(8);
  const text = renderLint(r);
  expect(text.split("\n").filter((l) => l.includes("priority-format"))).toHaveLength(3);
  expect(text).toContain("8 in all; hs lint --json lists every one");
});

test("a family named by a heading's key or an alias is placed; a bad alias and an unplaced name are named", async () => {
  writeFileSync(join(root, "r.md"), "| id | what | status | pri | capability |\n|---|---|---|---|---|\n| A-1 | x | open | P1 | travel |\n| A-2 | y | open | P1 | page-ui |\n| A-3 | z | open | P1 | pages |\n");
  writeFileSync(join(root, "atlas.md"), "## I. World\n### A. Travel `travel`\n- `travel.road` Roads\n### B. Page\n- `page.render` Render\n");
  const r = await lint(root, { register: { sources: ["r.md"] }, atlas: { source: "atlas.md", aliases: { "page-ui": "page.render", sound: "I.Z" } } });
  expect(r.warnings.map((w) => `${w.rule}: ${w.message.split(";")[0]}`)).toEqual([
    'alias: [atlas] aliases: sound points at "I.Z", which is no capability, node key or path in the atlas',
    'unmapped-capability: capability "pages" (A-3) is not in the atlas',
  ]);
});

test("NS-410: a stream whose where names no item field, or uses stream, is a lint error", async () => {
  writeFileSync(join(root, "r.md"), "| id | what | status | pri |\n|---|---|---|---|\n| A-1 | x | open | P1 |\n");
  const stream = { ok: { where: "capability = cli" }, typo: { where: "capabilty = cli" }, loop: { where: "stream = ok" } };
  const r = await lint(root, { register: { sources: ["r.md"] }, stream } as never);
  expect(r.errors.map((e) => `${e.where} ${e.rule}`)).toEqual([".haystack [stream.typo] stream-where", ".haystack [stream.loop] stream-where"]);
});

test("lint validates [adopt] link and setup (NS-476)", async () => {
  const bad = await lint(root, { adopt: { link: ["/abs", "../up"], setup: " " } } as never);
  expect(bad.errors.map((i) => i.rule)).toEqual(expect.arrayContaining(["adopt-link", "adopt-setup"]));
  const ok = await lint(root, { adopt: { link: ["node_modules", "packages/x/node_modules"], setup: "bun install --frozen-lockfile" } } as never);
  expect([...ok.errors, ...ok.warnings].filter((i) => i.rule.startsWith("adopt-"))).toEqual([]);
});

// NS-458: a pin naming a test its file does not declare is a lint error that says why, before verify calls it "does not hold".
test("lint names a pin whose test name was cut short, and hints at backticks", async () => {
  writeFileSync(join(root, "r.md"), "| id | what | status | pri |\n|---|---|---|---|\n| A-1 | One | open | P2 |\n");
  writeFileSync(join(root, "a.test.ts"), 'import { test } from "bun:test";\ntest("does x (a); then y", () => {});\ntest("plain", () => {});\n');
  const atlas = (name: string) => `## I. T\n### A. U\n- \`cap\` Cap\n  - pin: claim → a.test.ts › ${name}\n`;
  const run = async (name: string) => {
    writeFileSync(join(root, "atlas.md"), atlas(name));
    return lint(root, { register: { sources: ["r.md"] }, atlas: { source: "atlas.md" } });
  };
  const named = (r: Awaited<ReturnType<typeof run>>) => r.warnings.filter((w) => w.rule === "pin-test-name");
  expect(named(await run("plain"))).toEqual([]);
  expect(named(await run("`does x (a); then y`"))).toEqual([]);
  const bad = named(await run("does x (a); then z"));
  expect(bad.length).toBe(1);
  expect(bad[0]!.message).toContain('declares no test named "does x (a); then z"');
  expect(bad[0]!.message).toContain("backticks");
});

test("the name lint gives for a test of describe.each can be used as written: %s is each example's own words (NS-1040)", async () => {
  const { endOf, otherName } = await import("./test-ends.ts");
  const given = otherName(["a %s lamp > is lit"], "a lamp is lit")!;
  expect(given).toBe("a %s lamp is lit");
  const ran = { "a red lamp > is lit": "passed", "a blue lamp > is lit": "passed", "a lamp > is lit": "failed" } as const;
  expect(endOf(ran, given)).toBe("passed");
  expect(endOf({ ...ran, "a blue lamp > is lit": "failed" }, given)).toBe("failed");
  expect(endOf({ "uses 50% of it": "passed" }, "uses 50% of it")).toBe("passed");
  expect(endOf(ran, "a %s door is lit")).toBeUndefined();
});

// NS-1030: what a provider vouches for is not judged by its names, so a wrong one is only said, and only where it is surely wrong.
test("a provider's proof that names a test its spec has under another group is warned of, with the name to give; one found nowhere, or the end of a whole name, is not", async () => {
  writeFileSync(join(root, "v.test.ts"), [
    'import { describe, test } from "bun:test";', 'const at = { x: "made up" };',
    'describe("a lamp", () => {', '  test("is lit at dusk", () => {});', "  test(`burns ${1} hours`, () => {});", '  describe("in a hall", () => { test("is dimmed", () => {}); });', "});",
    'describe("a lantern", () => {', '  test("is lit at dusk", () => {});', "});", "test(at.x, () => {});", "",
  ].join("\n"));
  const proof = (test: string) => [{ file: "v.test.ts", test }];
  const names = ["a lamp › is lit at dusk", "a lamp a lamp is lit at dusk", "is lit at dusk", "a lamp burns 3 hours", "made up", "a lamp is dusk", "in a hall is dimmed", "a lantern is dimmed"];
  const pins = names.map((test, i) => ({ name: `p${i}`, capability: "cap", claim: test, holds: true, proofs: proof(test) }));
  const atlas = withProvided({ source: "provider:own", roots: [{ title: "T", path: "I", level: 2, line: 1, children: [], capabilities: [{ id: "cap", title: "Cap" }] }] } as unknown as Atlas, pins);
  expect((await misnamed(root, atlas)).map((m) => [m.id, m.named])).toEqual([["p1", "a lamp is lit at dusk"], ["p7", "a lamp in a hall is dimmed"]]);
  writeFileSync(join(root, "r.md"), "| id | what | status | pri |\n|---|---|---|---|\n| A-1 | One | open | P2 |\n");
  const r = await lint(root, { register: { sources: ["r.md"] }, atlas: { source: "provider:own" }, provider: { own: { command: "true" } } } as never, undefined, atlas);
  expect(r.warnings.filter((w) => w.rule === "pin-test-name").map((w) => w.message)[0]).toBe('pin p1: v.test.ts has no test "a lamp a lamp is lit at dusk"; it has "a lamp is lit at dusk"');
  expect(r.errors.filter((e) => e.rule === "pin-test-name")).toEqual([]);
});

test("lint (NS-299): shell syntax without shell = true warns, naming the table; shell = true, argv and plain commands are clean", async () => {
  writeFileSync(join(root, "bugs.md"), "| id | what | status | pri |\n|---|---|---|---|\n");
  const cfg = (support: Record<string, { command: string | string[]; shell?: boolean }>) => lint(root, { register: { sources: ["bugs.md"] }, support });
  const warned = async (support: Record<string, { command: string | string[]; shell?: boolean }>) => (await cfg(support)).warnings.filter((w) => w.rule === "command-shell-undeclared");
  const w = await warned({ piped: { command: "a | b" }, quoted: { command: "echo 'x'" }, env: { command: "A=1 bun test" }, both: { command: "bun check && bun test" } });
  expect(w.map((x) => x.where)).toEqual([".haystack [support.piped]", ".haystack [support.quoted]", ".haystack [support.env]", ".haystack [support.both]"]);
  expect(w.at(-1)!.message).toContain("add shell = true to [support.both]"); // NS-569
  expect(w[0]!.message).toContain("shell = true");
  expect(w[0]!.message).toContain("argv array");
  expect(await warned({ a: { command: "a | b", shell: true }, b: { command: ["a", "|", "b"] }, c: { command: "bun test --timeout 20000" } })).toEqual([]);
});

test("lint refuses a [land.merge] rule hs land would not run (NS-561)", async () => {
  writeFileSync(join(root, "bugs.md"), "| id | what | status | pri |\n|---|---|---|---|\n");
  const merge = { "doc/**/*.feature": "union", "test/fixtures/**": "lane", "gen.json": "trunk", "ratchets.json": "merge-it %O %A %B" };
  const found = async (m: Record<string, string>) => (await lint(root, { register: { sources: ["bugs.md"] }, land: { merge: m } })).errors.filter((e) => e.rule === "land-merge-rule").map((e) => e.message);
  expect(await found(merge)).toEqual([]);
  expect(await found({ a: "theirs", "b c": "lane", d: "merge-it %A" })).toEqual([
    '[land.merge] "a" = "theirs": it is "union", "lane", "trunk", "make: COMMAND" for a file COMMAND writes, or a command given %O %A %B',
    '[land.merge] "b c": a path pattern as in .gitattributes, without blanks',
    '[land.merge] "d" = "merge-it %A": it is "union", "lane", "trunk", "make: COMMAND" for a file COMMAND writes, or a command given %O %A %B',
  ]);
});

test("lint refuses a cache rule hs could not follow (NS-298)", async () => {
  writeFileSync(join(root, "bugs.md"), "| id | what | status | pri |\n|---|---|---|---|\n");
  const found = async (config: object) => (await lint(root, { register: { sources: ["bugs.md"] }, ...config } as never)).errors.filter((e) => e.rule === "cache-rule").map((e) => `${e.where} ${e.message}`);
  expect(await found({ measure: { m: { command: "x", inputs: ["a"], cache_env: ["CI"], cache_ttl: "10m" }, n: { command: "x", cache_ttl: "1h" } }, support: { t: { command: "x", cache_inputs: ["a"], cache_env: ["CI"] } } })).toEqual([]);
  expect(await found({ measure: { m: { command: "x", cache_ttl: "soon" }, n: { command: "x", cache_env: ["CI"] } }, support: { t: { command: "x", cache_ttl: "1h" } } })).toEqual([
    '.haystack [measure.m] cache_ttl "soon" is not a length of time: a number and s, m, h or d, as "10m"',
    ".haystack [measure.n] cache_env alone keeps nothing: declare inputs (the files the command reads) or cache_ttl beside it",
    ".haystack [support.t] a support task is reused only by the files it reads: declare cache_inputs beside cache_env or cache_ttl",
  ]);
});

test("a key hs does not read is named with those it does; a baseline that is not a file is an error (NS-708)", async () => {
  writeFileSync(join(root, "bugs.md"), HISTORY);
  const config = (text: string) => normalizeHaystackConfig(Bun.TOML.parse(`[register]\nsources = ["bugs.md"]\nprefixes = ["OR", "PG", "SS"]\n${text}`) as HaystackConfig);
  const said = async (text: string) => { const r = await lint(root, config(text)); return [...r.errors, ...r.warnings].filter((i) => /unknown-key|ratchet-baseline/.test(i.rule)).map((i) => `${i.level} ${i.where}: ${i.message}`); };
  expect(await said('[gate.land]\nrequires = ["lint"]\nstrategy = "fail-fast"\n')).toEqual(["warning .haystack [gate.land]: strategy is not read by hs, so it changes nothing; keys here: description, requires, mode, fresh"]);
  expect(await said('[ratchets.x]\ncommand = "true"\n')).toEqual(["warning .haystack: ratchets is not read by hs, so it changes nothing; there is no such table"]);
  expect(await said("[ratchet.x]\nsource = 'n.json'\nbaseline = 3\n")).toEqual(["error .haystack [ratchet.x]: ratchet x: baseline is the file its held value is kept in, not 3"]);
  // Names are the repository's own, and the old spellings are still read.
  expect(await said('[support]\ndir = "tools"\n[metric.any]\ncommand = "true"\n[alias]\nmorning = "stats"\n[land.merge]\n"*.md" = "union"\n[stream.a]\nwhere = "kind = defect"\n')).toEqual([]);
});

test("the keys hs knows are those its types name: bun scripts/gen-config-keys.ts writes them", async () => {
  const { FILE, generated } = await import("../../../scripts/gen-config-keys.ts");
  expect(await Bun.file(FILE).text()).toBe(await generated());
});
