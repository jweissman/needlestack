// hs register show explains itself (NS-214): the row as written, the item as read, and where it lands in each view.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proofSaid } from "./explain.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-explain-"));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  mkdirSync(join(root, "docs/sprints"), { recursive: true });
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  writeFileSync(
    join(root, ".haystack"),
    '[register]\nsources = ["docs/register.md"]\nstates = { closed = ["landed"] }\n\n[atlas]\nsource = "docs/atlas.md"\n\n[stream.parsing]\nwhere = "capability = parser"\n\n[epic.wishes]\nwhere = "kind = requirement"\n\n[sprint]\ndir = "docs/sprints"\n',
  );
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/parse.test.ts"), 'test("parses a thing", () => {});\n');
  writeFileSync(join(root, "docs/atlas.md"), "# Atlas\n\n## Product\n\n### Parts\n\n- `parser` the parser\n  - pin: it parses a thing → src/parse.test.ts › parses a thing\n- `report` the report\n");
  writeFileSync(
    join(root, "docs/register.md"),
    [
      "# Register",
      "",
      "| id | what | kind | status | priority | capability | owner |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| T-1 | parse a thing | defect | open | P1 | parser | agent |",
      "| T-2 | report a thing | requirement | landed (2026-11-02) | P2 | report | human |",
      "| T-3 | a late wish | requirement | open | P3 | nosuch | agent |",
      "",
    ].join("\n"),
  );
  writeFileSync(join(root, "docs/sprints/S-1.md"), `# Sprint S-1 ${day(-1)} to ${day(5)}\n\n## parsing\n\n- [ ] T-1 parse a thing\n`);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const hs = (...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

test("the default is a few lines; --why and --verbose give the whole explanation", () => {
  const short = hs("register", "show", "T-1");
  expect(short.code).toBe(0);
  expect(short.out.trim().split("\n").length).toBeLessThanOrEqual(9);
  expect(short.out).toContain("stream parsing");
  expect(short.out).toContain("in S-1");
  expect(short.out).toContain("punchlist #1");
  for (const flag of ["--why", "--verbose"]) {
    const full = hs("register", "show", "T-1", flag).out;
    expect(full).toContain("AS WRITTEN  docs/register.md:5");
    expect(full).toContain("| T-1 | parse a thing | defect | open | P1 | parser | agent |");
    expect(full).toContain('column "status": "open"');
    expect(full).toContain("the first stream whose where picks it: capability = parser");
    expect(full).toContain("in S-1, under parsing");
    expect(full).toContain("it parses a thing → src/parse.test.ts › parses a thing");
  }
});

test("a state word is shown with the list that read it; an unmapped capability and a non-defect say why", () => {
  const full = hs("register", "show", "T-2", "T-3", "--why").out;
  expect(full).toContain('"landed (2026-11-02)"');
  expect(full).toContain("is a [register] states word for closed");
  expect(full).toContain("plan         closed");
  expect(full).toContain("not in the atlas (an unmapped capability)");
  expect(full).toContain("epic wishes: where kind = requirement");
  expect(full).toContain("kind requirement is not listed");
  // --why is a switch: it does not swallow the id after it.
  expect(hs("register", "show", "--why", "T-3").code).toBe(0);
});

test("--json carries the explanation under a new key and leaves the item's own keys as they were", () => {
  const plain = JSON.parse(hs("register", "show", "T-1", "--json").out);
  const { hs: _, explain, ...item } = plain;
  expect(item).toMatchObject({ id: "T-1", kind: "defect", state: "open", pri: "P1", capability: "parser", source: "docs/register.md", line: 5 });
  expect(Object.keys(item)).toEqual(["id", "what", "kind", "state", "pri", "section", "source", "capability", "owner", "needs", "tags", "line"]);
  expect(explain.row.cells.status).toBe("open");
  expect(explain.lands.stream.name).toBe("parsing");
  expect(explain.lands.sprint).toEqual({ id: "S-1", in: true, stream: "parsing" });
  expect(explain.lands.punchlist.rank).toBe(1);
  expect(explain.lands.capability.pins[0].claim).toBe("it parses a thing");
  const many = JSON.parse(hs("register", "show", "T-1", "T-2", "--json").out).rows;
  expect(many.map((i: { id: string; explain: unknown }) => [i.id, !!i.explain])).toEqual([["T-1", true], ["T-2", true]]);
});

// NS-377: close on proof. Read from recorded runs; nothing is run, and nothing is refused.
test("of an item that is not there --json prints nothing, and not the word undefined (NS-1094)", () => {
  expect(hs("register", "show", "T-99", "--json")).toMatchObject({ code: 1, out: "" });
  expect(JSON.parse(hs("register", "show", "T-99", "T-1", "--json").out).rows).toHaveLength(1);
});

test("show names the pins that would prove an item, and says so when none does", () => {
  const one = hs("register", "show", "T-1").out;
  expect(one).toContain("proof: nothing passing on record");
  expect(one).toContain("pin it parses a thing (under capability parser): declared and present, not run");
  expect(one).toContain("do not name this item");
  expect(hs("register", "show", "T-3").out).toContain("proof: no pin or test proves this yet");
  const j = JSON.parse(hs("register", "show", "T-1", "--json").out);
  expect(j.explain.proof).toMatchObject({ proven: false, list: [{ kind: "pin", claim: "it parses a thing", passes: null }] });
  expect(JSON.parse(hs("register", "show", "T-3", "--json").out).explain.proof).toEqual({ list: [], proven: false });
});

test("a promise that lost its test heads the item's proof, and no other pin's pass hides it", () => {
  const file = join(root, "src/parse.test.ts");
  const was = readFileSync(file, "utf8");
  writeFileSync(file, 'test("renamed", () => {});\n');
  expect(hs("register", "show", "T-1").out).toContain("proof: 1 of 1 does not hold");
  writeFileSync(file, was);
  const list = [{ kind: "pin" as const, name: "a", via: "x", passes: true, says: "passes" }, { kind: "pin" as const, name: "b", via: "x", passes: false, says: "does not hold" }];
  const said = proofSaid({ list, proven: true });
  expect(said[0]).toBe("proof: 1 of 2 does not hold");
  expect(said[1]).toContain("pin b");
});

test("closing with no proof on record still closes, dry or applied, and says so in one line", () => {
  const dry = hs("register", "set", "T-3", "--state", "closed");
  expect(dry.code).toBe(0);
  expect(dry.out).toContain("would close T-3 with no proof on record");
  expect(dry.out).toContain("(T-3)");
  expect(dry.out).toContain("hs check T-3");
  // What will not be done has nothing to prove.
  expect(hs("register", "set", "T-3", "--state", "wontfix").out).not.toContain("no proof on record");
  const applied = hs("register", "set", "T-3", "--state", "closed", "--apply");
  expect(applied.code).toBe(0);
  expect(applied.out).toContain("closed T-3 with no proof on record");
});

test("set --append adds to the row's text, whatever it says now, and never beside --what (NS-564)", () => {
  const was = JSON.parse(hs("register", "show", "T-3", "--json").out).what as string;
  expect(hs("register", "set", "T-3", "--append", "seen | again", "--what", "x").err).toContain("give one of them");
  expect(hs("register", "set", "T-3", "--append", " seen | again ", "--apply").code).toBe(0);
  expect(JSON.parse(hs("register", "show", "T-3", "--json").out).what).toBe(`${was} seen / again`);
});
