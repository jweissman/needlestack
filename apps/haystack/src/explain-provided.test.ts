import { expect, test } from "bun:test";
import { parseAtlas, withProvided } from "./atlas.ts";
import { proofOf } from "./explain.ts";

test("a provider's pin with an item's own id is about that item, and about no other of its capability (NS-819)", async () => {
  const { atlas } = parseAtlas("## I. House\n\n- `lamp` The lamp\n", "atlas.md");
  const pin = (name: string, holds: boolean) => ({ name, capability: "lamp", claim: `what ${name} asked`, holds, proofs: [{ file: "test/lamp.test.ts", test: name }] });
  const given = withProvided(atlas, [pin("D-1", true), pin("D-2", false), pin("lamp-lights", true)]);
  const of = async (id: string) => (await proofOf({ root: import.meta.dir, item: { id, capability: "lamp", needs: [], tags: [] } as never, atlas: given, ids: new Set(["D-1", "D-2", "D-3"]) })).list.map((p) => [p.name, p.via, p.passes]);
  expect(await of("D-1")).toEqual([["D-1", "names this item", true], ["lamp-lights", "under capability lamp", true]]);
  expect(await of("D-2")).toEqual([["D-2", "names this item", false], ["lamp-lights", "under capability lamp", true]]);
  expect(await of("D-3")).toEqual([["lamp-lights", "under capability lamp", true]]);
});
