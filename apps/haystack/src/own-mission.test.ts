// NS-572: hs mission over a repository's own brief and its owner's asks, where it keeps them.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ownId } from "./mission-register.ts";

const root = mkdtempSync(join(tmpdir(), "hs-own-mission-"));
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const hs = (...args: string[]) => {
  const p = Bun.spawnSync(["bun", join(import.meta.dir, "cli.ts"), ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const DIR = "doc/mission-22/beta";
write(".haystack", `[register]\nsources = ["r.md"]\n[missions]\nbrief = "${DIR}/BRIEF.md"\nasks = "${DIR}/asks/"\n[plan]\ncommand = "cat plan.json"\n`);
write("plan.json", '{"slice": {"name": "the first hour", "members": ["X-1", "X-2", "X-4"], "gate": {"pri": ["P0", "P1"], "kinds": ["defect"]}}}');
write("r.md", `| id | what | kind | state | pri |\n|---|---|---|---|---|\n| X-1 | the lamp | defect | open | P1 |\n| X-2 | the wick | feature | closed | P2 |\n| X-3 | from asks/2026-12-02-oil.md | feature | open | P2 |\n| X-4 | nobody asked | feature | open | P2 |\n`);
write(`${DIR}/BRIEF.md`, "# Mission 22-beta: light\n\nProse.\n");
write(`${DIR}/asks/2026-12-01-light.md`, "# More light\n\nX-1 and X-2, not XX-1, nor X-99.\n");
write(`${DIR}/asks/2026-12-02-oil.md`, "The oil.\n");
write(`${DIR}/asks/README.md`, "# The asks: X-4\n");
Bun.spawnSync(["git", "init", "-q"], { cwd: root });

test("the brief is the active mission, with its asks, the items they became, and the plan's slice", () => {
  const { mission } = JSON.parse(hs("mission", "--json").out);
  expect(mission).toMatchObject({
    id: "m22-beta", state: "active", goal: "Mission 22-beta: light", brief: `${DIR}/BRIEF.md`,
    scope: { total: 3, closed: 1, open: 2 },
    slice: { name: "the first hour", total: 3, open: 2, defects: ["X-1"] },
    asks: { total: 2, recent: [
      { date: "2026-12-02", title: "oil", path: `${DIR}/asks/2026-12-02-oil.md`, items: 1, open: ["X-3"] },
      { date: "2026-12-01", title: "More light", path: `${DIR}/asks/2026-12-01-light.md`, items: 2, open: ["X-1"] },
    ] },
  });
  expect("phase" in mission).toBe(false);
  expect(hs("mission").out).toContain("  slice    the first hour · 2 of 3 left · 1 live defect\n");
  expect(hs("mission", "slice").out).toContain("the first hour: 2 left of 3; 1 live defect: X-1\n");
  expect(hs("mission", "asks").out).toContain("  2026-12-01  More light: 1 left of 2: X-1\n");
  expect(JSON.parse(hs("mission", "list", "--json").out).missions.map((m: { id: string }) => m.id)).toEqual(["m22-beta"]);
});

test("hs never writes it, and lint says when it or its asks are not there", () => {
  for (const args of [["advance", "--apply"], ["new", "23", "--apply"]]) expect(hs("mission", ...args)).toMatchObject({ code: 2, err: expect.stringContaining("which hs only reads") });
  expect(hs("lint").out).not.toContain("mission-");
  write(".haystack", '[register]\nsources = ["r.md"]\n[missions]\nbrief = "gone/BRIEF.md"\nasks = "gone/asks"\n');
  const errors = JSON.parse(hs("lint", "--json").out).errors.map((e: { message: string }) => e.message);
  expect(errors).toEqual(["brief gone/BRIEF.md does not exist", "asks gone/asks does not exist"]);
});

test("it is named by its path", () => {
  const p = ["alpha", "beta"];
  expect(["doc/mission-22/beta/BRIEF.md", "m/7/brief.md", "plans/spring/brief.md", "BRIEF.md"].map((x) => ownId(x, p))).toEqual(["m22-beta", "m7", "spring", "mission"]);
});
