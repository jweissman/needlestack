import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addNote, planTriage, readNotes } from "./notes.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-notes-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("triage marks the notes that say something as carried by an item, or by none with a reason; nothing is written", async () => {
  await addNote(root, {}, "hs work escalated NS-1: every rung was stuck", "haystack");
  await addNote(root, {}, "hs work escalated NS-2: every rung was stuck", "haystack");
  await addNote(root, {}, "the page is slow", "joe");
  const plan = await planTriage(root, {}, "every rung was stuck", "NS-9");
  expect(plan.marked).toHaveLength(2);
  expect(plan.next).toContain("every rung was stuck → NS-9");
  expect((await readNotes(root)).filter((n) => !n.triaged)).toHaveLength(3); // a plan, not a write
  await Bun.write(join(root, plan.path), plan.next);
  expect((await readNotes(root)).map((n) => n.triaged)).toEqual(["NS-9", "NS-9", undefined]);
  // none, with a reason, for a note that needs no item; the reason is one token in the marker.
  expect((await planTriage(root, {}, "slow", "none: duplicate of a closed item")).next).toContain("the page is slow → none:-duplicate-of-a-closed-item");
  await expect(planTriage(root, {}, "slow", "whatever")).rejects.toThrow("--to takes an item id");
});
