import { expect, test } from "bun:test";
import type { Item } from "./register.ts";
import { overlap, renderTidy, shortlist, tidy } from "./tidy.ts";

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

test("an open item whose words say a part is done is named, with the two commands that would split it; a bare 'partly' is not (NS-375)", () => {
  const t = tidy([
    item("B-1", "A journey is one act. **Partly (15 Nov):** a fight told over the place is one act; the map is not"),
    item("B-2", "The title screen is partly done"),
    item("B-3", "[x] the door [ ] the window"),
    item("B-4", "Rows partly beyond the safe area"),
    item("B-5", "The lamp. Partly: the wick", { state: "closed" }),
  ]);
  expect(t.mixed.map((m) => m.id)).toEqual(["B-1", "B-2", "B-3"]);
  expect(t.mixed[0]!.says).toStartWith("Partly (15 Nov):");
  expect(t.mixed[0]!.propose).toEqual([
    'hs register add --what "the rest of B-1: …" --kind requirement --pri P2 --capability register',
    'hs register set B-1 --what "the part that is done" --state closed --reason "the rest is its own item"',
  ]);
  expect(renderTidy(t, [])).toContain("nothing here is applied");
});

test("the pairs that read alike are those every pair compared would give, in the same order (NS-725)", () => {
  const vocabulary = "lamp clock kitchen flickers landing register measure trunk lane night ticks slowly".split(" ");
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const items = Array.from({ length: 60 }, (_, i) => item(`C-${i}`, Array.from({ length: 2 + Math.floor(next() * 7) }, () => vocabulary[Math.floor(next() * vocabulary.length)]).join(" ")));
  const every = items.flatMap((a, x) => items.slice(x + 1).map((b) => ({ a: a.id, b: b.id, overlap: overlap(a.what, b.what) }))).filter((p) => p.overlap >= 0.6);
  expect(every.length).toBeGreaterThan(10);
  expect(tidy(items, 0.6).lookalikes).toEqual(every.map((p) => ({ ...p, overlap: Math.round(p.overlap * 100) / 100 })).sort((p, q) => q.overlap - p.overlap).slice(0, 10));
});
