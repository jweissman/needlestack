import { expect, test } from "bun:test";
import type { Item } from "./register.ts";
import { tidy } from "./tidy.ts";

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
