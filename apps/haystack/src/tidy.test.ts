import { expect, test } from "bun:test";
import type { Item } from "./register.ts";
import { shortlist, tidy } from "./tidy.ts";

const item = (id: string, what: string, over: Partial<Item> = {}): Item => ({ id, what, kind: "requirement", state: "open", pri: "P2", capability: "register", owner: "agent", needs: [], ...over }) as Item;

test("tidying by plain arithmetic: open items that read alike, items with no owner, items with no capability", () => {
  const t = tidy([
    item("A-1", "hs register set changes only state; correcting an item's text means hand-editing the Markdown register"),
    item("A-2", "Grooming register items is hand-editing: no command changes an item's text or priority in the Markdown"),
    item("A-3", "The pals page shows the lobby with services and workers", { owner: undefined }),
    item("A-4", "A completely different thing about landing batches", { capability: undefined }),
    item("A-5", "hs register set changes only state; correcting text means hand-editing", { state: "closed" }),
  ]);
  expect(t.lookalikes.map((l) => [l.a, l.b])).toEqual([["A-1", "A-2"]]); // closed items are never in it
  expect(t.ownerless).toEqual(["A-3"]);
  expect(t.unplaced).toEqual(["A-4"]);
});

test("only the items that share most words are asked about; a short register, or a text too short to rank by, still has some", () => {
  const items = Array.from({ length: 200 }, (_, i) => ({ id: `T-${i}`, kind: "defect", state: "open", what: i === 7 ? "the kitchen lamp flickers at night" : `clock number ${i} runs slow` })) as Parameters<typeof shortlist>[1];
  const near = shortlist("a kitchen lamp that flickers", items, 5);
  expect(near.map((i) => i.id)).toContain("T-7");
  expect(near.length).toBeLessThanOrEqual(5);
  expect(shortlist("lamp", items, 5).map((i) => i.id)).toEqual(["T-195", "T-196", "T-197", "T-198", "T-199"]);
  expect(shortlist("anything", items.slice(0, 3), 5)).toHaveLength(3);
});
