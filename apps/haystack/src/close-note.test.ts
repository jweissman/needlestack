import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeProblem, closesSay, leftProblem, noteText, saysBoth, trailers } from "./close-note.ts";
import { notesOf } from "./land-batch.ts";
import { lint } from "./lint.ts";
import type { Item } from "./register.ts";

const root = mkdtempSync(join(tmpdir(), "hs-close-note-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
mkdirSync(join(root, "docs/sprints"), { recursive: true });
writeFileSync(join(root, "docs/sprints/S-4.md"), `# Sprint S-4: ${day(-2)} → ${day(5)}\n\n## work\n\n- [ ] X-1 a\n- [ ] X-2 b\n- [ ] X-3 c\n`);
const facts = { items: [{ id: "X-1", state: "open" }, { id: "X-2", state: "open" }] as Item[], partial: [] };
const config = (closes_say?: string) => ({ register: { sources: ["r.md"], ...(closes_say ? { closes_say } : {}) } }) as never;

test("the two trailers are read on lines of their own, whatever their case, with a folded line joined; prose is not one", () => {
  expect(trailers("X-1: a\n\nshown-BY: bun test lamp\n  and it gave 3 passes\nLEFT: none\n")).toEqual({ shown: "bun test lamp and it gave 3 passes", left: "none" });
  expect(trailers("X-1: a\n\nIt is Shown-by: nothing\nLeft:\n")).toEqual({});
});

test("of several commits that lead with an id, the newest that says a thing is the one kept", () => {
  const notes = notesOf(["X-1: more\n\nShown-by: new", "X-1, X-2: first\n\nShown-by: old\nLeft: none"], new Set(["X"]));
  expect(notes.get("X-1")).toEqual({ shown: "new", left: "none" });
  expect(notes.get("X-2")).toEqual({ shown: "old", left: "none" });
});

test("what is left is held by another item that there is; a register not wholly read says nothing is absent", () => {
  expect(leftProblem("X-1", "None", facts)).toBeUndefined();
  expect(leftProblem("X-1", "X-2", facts)).toBeUndefined();
  expect(leftProblem("X-1", "X-2 and X-9", facts)).toContain("X-9");
  expect(leftProblem("X-1", "the docs", facts)).toContain("the, docs");
  expect(leftProblem("X-1", "X-1", facts)).toContain("cannot be left to itself");
  expect(leftProblem("X-1", "X-9", { ...facts, partial: [{}] as never })).toBeUndefined();
});

test("a cell says both, or a decision settled it; the reason goes first", () => {
  expect(noteText({ shown: "t", left: "NONE" }, "why")).toBe("why; shown by t; left: none");
  expect(noteText({})).toBeUndefined();
  expect(saysBoth("closed (2026-12-25): why; shown by t; left: none")).toBe(true);
  expect(saysBoth("closed (2026-12-25): settled by docs/decisions/a.md")).toBe(true);
  expect(saysBoth("closed (2026-12-25): shown by t")).toBe(false);
});

test("closes_say that names no sprint is an error of lint, and never read as off", async () => {
  writeFileSync(join(root, "r.md"), "| id | what | state | pri |\n|---|---|---|---|\n| X-1 | a | open | P1 |\n");
  expect((await lint(root, config("soon"))).errors.map((e) => e.rule)).toContain("closes-say");
  expect(() => closesSay(root, config("soon"))).toThrow("closes_say");
});

test("the change is refused where it is asked for, and lint does not ask a checklist, which has nowhere to say it", async () => {
  expect(closeProblem(root, config("S-4"), facts, { id: "X-1", state: "closed" }, {})).toContain("--shown");
  expect(closeProblem(root, config("S-5"), facts, { id: "X-1", state: "closed" }, {})).toBeUndefined();
  writeFileSync(join(root, "r.md"), "## Now\n\n- [x] X-1 a\n- [ ] X-2 b\n");
  const l = await lint(root, config("S-4"));
  expect(l.checked.rows).toBe(2);
  expect(l.warnings.filter((w) => w.rule === "unshown-close")).toEqual([]);
});
