// One word, one number (NS-816), a provider's pins are pins (NS-817), and a report of nothing says so (NS-818): what reading every
// report hs gives of its largest adopter found. The register, the map and the pins here all come from a provider, as they do there.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { renderComment } from "./ci.ts";
import { tidy } from "./tidy.ts";

const BIN = join(import.meta.dir, "../../../bin/hs");
const root = mkdtempSync(join(tmpdir(), "hs-one-word-"));
const at = (cwd: string, ...words: string[]) => {
  const p = Bun.spawnSync([process.execPath, BIN, ...words], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
  return { out: p.stdout.toString().trimEnd(), err: p.stderr.toString(), code: p.exitCode };
};
const hs = (...words: string[]) => at(root, ...words).out;

const items = [
  ...[1, 2, 3, 4, 5].map((n) => ({ id: `D-${n}`, what: `the lamp flickers in way ${n}`, kind: "defect", state: "open", pri: "P2", capability: "lamp" })),
  ...[6, 7].map((n) => ({ id: `D-${n}`, what: `a parked fault of the lamp, ${n}`, kind: "defect", state: "held", pri: "P2", capability: "lamp" })),
  { id: "D-8", what: "the clock loses a minute", kind: "defect", state: "open", pri: "P2", capability: "clock" },
  { id: "D-9", what: "the clock struck thirteen", kind: "defect", state: "closed", pri: "P2", capability: "clock" },
];
const pins = [1, 2, 3].map((n) => ({ id: `lamp-${n}`, capability: "lamp", claim: `the lamp lights in way ${n}`, holds: true, proofs: [{ file: "test/lamp.test.ts", test: `lamp-${n}` }] }));

beforeAll(() => {
  const write = (p: string, t: string) => (mkdirSync(join(root, p, ".."), { recursive: true }), writeFileSync(join(root, p), t));
  write(".haystack", '[register]\nsources = ["provider:native"]\n\n[atlas]\nsource = "provider:native"\n\n[provider.native]\ncommand = "bun provide.ts"\ncensus = "census.json"\n');
  const given = { schema: 1, items, capabilities: ["lamp", "clock", "bell"].map((id) => ({ id, title: `The ${id}` })), pins };
  write("given.json", JSON.stringify(given));
  write("provide.ts", 'const rev = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();\nconsole.log(JSON.stringify({ ...(await Bun.file("given.json").json()), revision: rev }));\n');
  write("test/lamp.test.ts", "// what the provider runs\n");
  write("test/fixture.json", "{}\n");
  write("web/lamp.css", ".lamp { color: gold }\n");
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "x"]]) Bun.spawnSync(["git", ...a], { cwd: root });
  at(root, "ratchets", "--update");
  at(root, "verify");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("open is one number in every report, and what is held is said beside it, never in it (NS-816)", () => {
  expect(hs("stats", "register")).toContain("9 work items · 6 open · 2 held · 1 closed");
  expect(hs("atlas")).toContain("1 items done, 6 open, 2 held");
  expect(hs("atlas", "--all")).toContain("(6 open, 2 held)");
  expect(hs("tidy", "ownerless")).toContain("6 items with no owner");
  expect(hs("kanban")).toMatch(/open +6 items/);
  expect(hs("readiness")).toMatch(/defects +6 open/);
  expect(JSON.parse(hs("atlas", "--json")).totals).toMatchObject({ items: 9, open: 6, held: 2, closed: 1, unfiled: 1 });
});

test("an item of a held initiative is held in the atlas, tidy and readiness too, as it is in stats and kanban (NS-427, NS-816)", () => {
  const cwd = mkdtempSync(join(tmpdir(), "hs-one-word-held-"));
  try {
    writeFileSync(join(cwd, ".haystack"), '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n');
    writeFileSync(join(cwd, "a.md"), "# A\n\n## I. H\n\n- `lamp` Lamp\n");
    writeFileSync(join(cwd, "r.md"), "| id | what | kind | state | pri | capability | initiative |\n|---|---|---|---|---|---|---|\n| I-1 | parked | initiative | held | P2 | | |\n| H-1 | its child | defect | open | P2 | lamp | I-1 |\n| H-2 | parked itself | defect | held | P2 | lamp | |\n| D-1 | a fault | defect | open | P2 | lamp | |\n");
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd });
    expect(at(cwd, "stats", "register").out).toContain("1 open · 2 held");
    expect(at(cwd, "atlas").out).toContain("1 open, 2 held");
    expect(at(cwd, "atlas", "--open", "--items").out).not.toMatch(/H-1|H-2/);
    expect(at(cwd, "tidy", "ownerless").out).toContain("1 item with no owner");
    expect(at(cwd, "readiness").out).toMatch(/defects +1 open/);
    expect(at(cwd, "kanban").out).toMatch(/open +1 item\n[^]*held +2 items/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("a held item is still looked at for a twin, and nothing else is asked of it", () => {
  const item = (id: string, state: string) => ({ id, state, kind: "defect", what: "the kitchen lamp flickers when rain falls", pri: "P2" }) as never;
  expect(tidy([item("A-1", "open"), item("A-2", "held"), item("A-3", "closed")])).toMatchObject({ lookalikes: [{ a: "A-1", b: "A-2" }], ownerless: ["A-1"], unplaced: ["A-1"] });
});

test("hs repo and hs repo areas count the same source and test files: a data file kept beside tests is not a test (NS-816)", () => {
  const [areas, repo] = [JSON.parse(hs("repo", "areas", "--json")), JSON.parse(hs("repo", "--json"))];
  expect(areas.tests).toEqual(repo.tests);
  expect(areas.tests).toMatchObject({ files: 1, source_files: 2 });
});

test("a provider's pins count wherever pins do: what leans on one test, what has no pin, and what tutor teaches (NS-817)", () => {
  const proof = hs("stats", "proof");
  expect(proof).toContain("file test/lamp.test.ts proves 3: lamp-1, lamp-2, …");
  expect(proof).toMatch(/no pin +1\n +D-8 P2 \(clock\)/);
  expect(proof).toContain("(a provider says what proves each pin)");
  expect(proof).toContain("(all 3 pins have a recorded result)");
  expect(hs("tutor")).toMatch(/in-use +register · atlas and pins/);
});

test("done is of every item, delivered is of what was asked for, and a file that holds no number is not one of held numbers (NS-851)", () => {
  expect(hs("atlas", "clock")).toContain("1 of 2 done"); // both are defects
  expect(hs("atlas")).not.toContain("delivered");
  expect(hs("readiness", "clock")).not.toContain("1 of 2");
  // census.json holds ids.
  expect(hs("baselines")).toStartWith(`BASELINES  ${basename(root)} · 0 files of numbers that may not get worse, and 1 with no number in it`);
});

test("hs ratchets, where none is declared and the repository holds numbers of its own, says that it does (NS-1088)", () => {
  const own = join(root, "own-baseline.json");
  writeFileSync(own, '{"slow":3,"long":{"files":4}}');
  try {
    const lines = hs("ratchets").split("\n");
    expect(lines[0]).toStartWith("no ratchet is declared, so none was measured");
    expect(lines[1]).toBe("This repository does hold 2 numbers in 1 file of its own, which hs reads and does not measure: hs ratchets --baselines lists them");
  } finally {
    rmSync(own);
  }
});

test("a report of nothing says so: no tick over no ratchet, no verdict that holds over no observation, no list of the whole register (NS-818)", () => {
  expect(hs("ratchets")).toStartWith("no ratchet is declared, so none was measured: hs ratchets add");
  expect(at(root, "ratchets").code).toBe(0);
  expect(hs("stats", "gates")).not.toContain("ratchets"); // of nothing measured there is no tick (NS-851)
  expect(hs("repo", "tasks")).toStartWith("no tasks declared:");
  expect(hs("epics", "uncovered")).toStartWith("EPICS  none declared:");
  const comment = renderComment({ base: "abcdef0123", changed: ["a.ts"], pins: [], ratchets: [], items: [] });
  expect(comment).toContain("### Haystack: nothing to judge");
  expect(comment).toContain("no verdict: no pin's proving test changed, and no ratchet is defined");
  expect(comment).not.toMatch(/✓|hold/);
});
