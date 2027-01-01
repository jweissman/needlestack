// NS-1162, NS-1163: a list in a repository's own words. A severity or a priority in words is a priority to every command, and a list hs cannot read is never "0 open".
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { priorityCell, priorityOf } from "./register-words.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
function repo(list: string, sources = "docs/backlog.md") {
  const root = mkdtempSync(join(tmpdir(), "hs-severity-"));
  made.push(root);
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs/backlog.md"), `# Backlog\n\n${list}`);
  writeFileSync(join(root, "docs/atlas.md"), "# What it does\n\n## Shop\n");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["${sources}"]\nstates = { active = ["in progress"] }\n\n[atlas]\nsource = "docs/atlas.md"\n\n[gate.ship]\nrequires = ["register: no open P0"]\n`);
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-qm", "x"]]) Bun.spawnSync(["git", ...a], { cwd: root });
  const hs = (...a: string[]) => {
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), ...a], { cwd: root, stdin: "ignore", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_TELEMETRY: "off" } });
    return r.stdout.toString() + r.stderr.toString();
  };
  return { hs, list: () => readFileSync(join(root, "docs/backlog.md"), "utf8") };
}
const TABLE = (column: string, a: string, b: string, c: string) => `| ID | Title | Status | ${column} |\n|---|---|---|---|\n| B-1 | slow page | In progress | ${b} |\n| B-2 | login loops | Open | ${a} |\n| B-3 | typo | Open | ${c} |\n`;

test("a Severity column alone, and a Priority column in words, are priorities to each command, and a gate on P0 sees the critical one (NS-1162)", () => {
  for (const column of ["Severity", "Priority"]) {
    const { hs } = repo(TABLE(column, "Critical", "Medium", "Low"));
    expect(hs()).toContain("3 open · 1 P0");
    expect(hs("register", "--pri", "P0")).toContain("B-2");
    expect(hs("next").split("\n")[0]).toContain("B-2");
    expect(hs("lint")).not.toMatch(/missing-priority|missing-column|priority-format/);
    expect(hs("gate", "ship")).toContain("login loops  (B-2)");
  }
}, 60_000);

test("a priority is written in the words of its column, in a row that is there and in a new one (NS-1162)", () => {
  const words = repo(TABLE("Severity", "critical", "medium", "low"));
  expect(words.hs("set", "B-3", "--pri", "P1", "--apply")).toContain("set B-3 pri low → high (P1)");
  words.hs("bug", "the cart empties itself after a minute", "--pri", "P0", "--apply");
  expect(words.list()).toContain("| B-3 | typo | Open | high |");
  expect(words.list()).toMatch(/\| B-4 \| the cart empties itself after a minute[^|]* \| open \| critical \|/);
  const own = repo(TABLE("Priority", "P0", "P2", "P3"));
  expect(own.hs("set", "B-3", "--pri", "P1", "--apply")).toContain("set B-3 pri P3 → P1");
  expect(own.list()).toContain("| B-3 | typo | Open | P1 |");
}, 60_000);

test("which words mean which, and what a cell is written as beside the others", () => {
  expect(["Blocker", "S1", "moderate", "trivial", "P1", "soon", "", undefined].map((w) => priorityOf(w))).toEqual(["P0", "P1", "P2", "P3", undefined, undefined, undefined, undefined]);
  expect(priorityCell("P1", ["Critical", "Major"], true)).toBe("Major");
  expect(priorityCell("P1", ["S0", "S2"], true)).toBe("S1");
  expect(priorityCell("P2", [], true)).toBe("Medium");
  expect(priorityCell("P2", ["P0"], false)).toBe("P2");
});

test("a list with no ID column is named where there would be 0 open, and items on no part of the map are counted in its first line (NS-1163)", () => {
  const unread = repo("| Ref | Title | Status |\n|---|---|---|\n| B-1 | login loops | Open |\n", "docs/register.md");
  for (const page of [unread.hs(), unread.hs("next")]) expect(page).toContain('docs/backlog.md: its table has a status and no ID column. Rename "Ref" to ID, and name the file in .haystack: [register] sources = ["docs/backlog.md"]');
  expect(unread.hs("next")).not.toContain("nothing is filed yet");
  expect(repo(TABLE("Priority", "P0", "P2", "P3")).hs("atlas").split("\n")[0]).toContain("3 items are filed and on no part of it");
}, 60_000);
