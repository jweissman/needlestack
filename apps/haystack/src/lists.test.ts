// NS-766: the list reports in one screen: the few first, how many more, and every word on them answering.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const root = mkdtempSync(join(tmpdir(), "hs-lists-"));
const hs = (...words: string[]) => {
  const p = Bun.spawnSync([process.execPath, BIN, ...words], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
  return { out: p.stdout.toString().trimEnd(), err: p.stderr.toString(), code: p.exitCode };
};
const ids = (from: number, n: number) => Array.from({ length: n }, (_, k) => `D-${from + k}`);

beforeAll(() => {
  const write = (p: string, t: string) => (mkdirSync(join(root, p, ".."), { recursive: true }), writeFileSync(join(root, p), t));
  write(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "atlas.md"\n\n[stream.hall]\nwhere = "capability = lamp"\n\n[epic.light]\nwhere = "capability = lamp"\n\n[epic.time]\nwhere = "capability = clock"\n');
  write("atlas.md", "# Atlas\n\n## I. House (the one we have)\n\n### A. Rooms\n\n- `lamp` The lamp\n\n### B. Stairs\n\n- `clock` The clock\n- `bell` The bell\n");
  const rows = [...ids(1, 20).map((id) => `| ${id} | the lamp flickers in way ${id} | defect | open | P2 | lamp |`), "| D-30 | wind the clock | requirement | closed | P2 | clock |", "| D-31 | a parked fault | defect | held | P2 | lamp |"];
  write("r.md", `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n`);
  for (let d = 10; d < 22; d++) write(`docs/decisions/2026-11-${d}-ruling-${d}.md`, `# Ruling ${d} on the lamp\n\n${d === 21 ? "It supersedes ruling 20." : "Decided."}\n`);
  for (let k = 1; k <= 10; k++) write(`held/part${k}.baseline.json`, JSON.stringify(Object.fromEntries(Array.from({ length: k }, (_, n) => [`n${n}`, n]))));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  Bun.spawnSync(["git", "add", "held"], { cwd: root });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a long list shows its first few and how many more, and --all prints every one (NS-766)", () => {
  const front = hs("punchlist");
  expect([front.code, front.out.match(/^ {2}D-\d+/gm)!.length]).toEqual([0, 8]);
  expect(front.out).toContain("20 open defects and friction, worst first");
  expect(front.out).toContain("… 12 more: hs punchlist --all");
  expect(front.out).toContain("1 not ranked: D-31");
  expect(front.out.split("\n").length).toBeLessThanOrEqual(16);
  const all = hs("punchlist", "--all").out;
  for (const id of ids(1, 20)) expect(all).toContain(` ${id} `);
  expect(hs("punchlist", "held").out).toContain("D-31 (its own state) · a parked fault");
  expect(hs("decisions").out).toContain("… 4 more: hs decisions --all");
  expect(hs("decisions", "--all").out).toContain("2026-11-10-ruling-10");
  expect(hs("decisions", "supersedes").out).toContain("Ruling 21 on the lamp → ruling 20");
  expect(hs("tidy", "ownerless", "--all").out.match(/^ {2}D-\d+/gm)!.length).toBe(20);
});

test("hs atlas says where the work is, a part of it opens by its name, and --all is the whole map (NS-766)", () => {
  const front = hs("atlas").out;
  expect(front).toContain("1 items done, 20 open, 1 held");
  expect(front).toMatch(/rooms +░{10} 0 of 21 done · 20 open, 1 held\n +stairs +█{10} 1 of 1 done · none open/);
  expect(front).toContain("1 of 3 capabilities have no item filed");
  expect(hs("atlas", "rooms").out).toMatch(/^ATLAS rooms {2}\S+ · Rooms: ░{10} 0 of 21 done · 20 open, 1 held.*\n {2}lamp /);
  // What a heading adds in brackets is no part of its name.
  expect(hs("atlas", "house").code).toBe(0);
  expect(hs("atlas", "lamp").out).toContain("hs readiness lamp opens it");
  expect(hs("atlas", "unfiled").out).toContain("bell  The bell");
  expect(hs("atlas", "--all").out).toContain("A. Rooms");
  expect(hs("atlas", "rooms", "--all").out).toStartWith("  A. Rooms");
  expect(hs("atlas", "--short").out).toBe("1 of 22 done  🐞 20  ✨ 0  🧭 3");
  const bad = hs("atlas", "rooom");
  expect([bad.code, bad.out]).toEqual([2, ""]);
  expect(bad.err).toContain('does not take "rooom" (did you mean rooms?)');
});

test("an epic, a stream and a column open by name, and a name there is none of is refused (NS-766)", () => {
  expect(hs("epics").out).toMatch(/light +░{10} 0 of 21 done · 20 open · 1 held\n +finished +1 epic: time/);
  expect(hs("epics", "light").out).toContain("… 8 more: hs epics light --all\n  held: D-31");
  expect(hs("streams").out).toMatch(/hall +20 open/);
  expect(hs("streams", "hall").out).toContain("picks: capability = lamp");
  expect(hs("kanban").out).toMatch(/open +20 items\n +D-1 P2/);
  expect(hs("kanban", "held").out).toContain("D-31 P2 · a parked fault");
  expect(hs("kanban", "held", "--ids").out).toBe("D-31");
  expect(hs("kanban", "--all").out).toContain("OPEN 20");
  for (const words of [["epics", "nope"], ["streams", "nope"], ["kanban", "nope"]]) {
    const r = hs(...words);
    expect([words[0], r.code, r.out]).toEqual([words[0], 2, ""]);
    expect(r.err).toContain('does not take "nope"');
  }
});

test("held numbers and unattended work are counted on the front page and listed behind their word (NS-766)", () => {
  const held = hs("baselines");
  expect(held.out).toContain("10 files of numbers that may not get worse");
  expect(held.out).toMatch(/held\/part10\.baseline\.json · 10 numbers\n/);
  expect(held.out).toContain("… 4 more: hs baselines unchecked --all");
  expect(hs("baselines", "unchecked", "--all").out).toContain("held/part1.baseline.json · 1 number");
  expect(hs("baselines", "--all").out).toContain("held but not gated");
  expect(hs("burnzone").out).toContain("20 kept out, by why");
  const near = hs("burnzone", "near", "--all").out;
  for (const id of ids(1, 20)) expect(near).toContain(id);
  expect(hs("tidy", "--json", "partly").code).toBe(2);
});

test("--json judges a word and a file as the screen does: no such domain is refused, and a file that is not JSON fails", () => {
  const at = mkdtempSync(join(tmpdir(), "hs-lists-json-"));
  const run = (...words: string[]) => Bun.spawnSync([process.execPath, BIN, ...words, "--json"], { cwd: at, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_OFFLINE: "1" } });
  try {
    writeFileSync(join(at, ".haystack"), '[boundary.parts]\nfiles = ["src/**/*.ts"]\nmodules = { ui = ["src/ui/**"], db = ["src/db/**"] }\nallow = { ui = ["db"], db = [] }\n');
    for (const d of ["ui", "db", "held"]) mkdirSync(join(at, d === "held" ? d : `src/${d}`), { recursive: true });
    for (const d of ["ui", "db"]) writeFileSync(join(at, `src/${d}/a.ts`), "export const a = 1;\n");
    writeFileSync(join(at, "held/broken.baseline.json"), "{ not json");
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: at });
    Bun.spawnSync(["git", "add", "."], { cwd: at });
    expect(run("domains", "ui").stdout.toString()).toMatch(/"module": "ui"/);
    expect(run("domains", "ui").stdout.toString()).not.toMatch(/"module": "db"/);
    expect(run("domains", "attic").exitCode).toBe(2);
    expect(run("baselines").exitCode).toBe(1);
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
});
