import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAtlas, withProvided } from "./atlas.ts";
import { explain, proofOf } from "./explain.ts";
import { snapshotScope } from "./gitmemo.ts";
import { readRegister } from "./register.ts";

test("a provider's pin with an item's own id is about that item, and about no other of its capability (NS-819)", async () => {
  const { atlas } = parseAtlas("## I. House\n\n- `lamp` The lamp\n", "atlas.md");
  const pin = (name: string, holds: boolean) => ({ name, capability: "lamp", claim: `what ${name} asked`, holds, proofs: [{ file: "test/lamp.test.ts", test: name }] });
  const given = withProvided(atlas, [pin("D-1", true), pin("D-2", false), pin("lamp-lights", true)]);
  const of = async (id: string) => (await proofOf({ root: import.meta.dir, item: { id, capability: "lamp", needs: [], tags: [] } as never, atlas: given, ids: new Set(["D-1", "D-2", "D-3"]) })).list.map((p) => [p.name, p.via, p.passes]);
  expect(await of("D-1")).toEqual([["D-1", "names this item", true], ["lamp-lights", "under capability lamp", true]]);
  expect(await of("D-2")).toEqual([["D-2", "names this item", false], ["lamp-lights", "under capability lamp", true]]);
  expect(await of("D-3")).toEqual([["lamp-lights", "under capability lamp", true]]);
});

test("many items are explained from one reading of the files, each in its own words (NS-994)", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-explain-"));
  try {
    writeFileSync(join(root, "register.md"), "| ID | What | Kind | State | Pri | Capability |\n| --- | --- | --- | --- | --- | --- |\n| D-1 | the lamp flickers | defect | open | P1 | lamp |\n| D-2 | the lamp hums | defect | closed | P2 | lamp |\n| D-3 | a taller lamp | feature | open | P3 | shade |\n");
    writeFileSync(join(root, "lamp.test.ts"), '// D-3\ntest("lights", () => {});\n');
    const config = { register: { sources: ["register.md"] } } as never;
    const { atlas } = parseAtlas("## I. House\n\n- `lamp` The lamp\n  - pin: it lights → lamp.test.ts › lights\n", "atlas.md");
    const { items } = await readRegister(root, { sources: ["register.md"] } as never);
    const one = async (item: (typeof items)[number]) => ({ ...(await explain({ root, config, item, items, atlas })), proof: await proofOf({ root, item, atlas }) });
    const apart = [];
    for (const i of items) apart.push(await one(i));
    expect(apart.map((a) => [a.row.text?.slice(2, 5), a.lands.punchlist.listed, a.proof.list.map((p) => p.via)])).toEqual([["D-1", true, ["under capability lamp"]], ["D-2", false, ["under capability lamp"]], ["D-3", false, ["cites this item's id"]]]);
    const together = await snapshotScope(async () => {
      const first = await one(items[0]!);
      await one(items[2]!); // the only one that looks for its id in the test
      for (const f of ["register.md", "lamp.test.ts"]) writeFileSync(join(root, f), ""); // whatever is read again now is empty
      return [first, await one(items[1]!), await one(items[2]!)];
    });
    expect(together).toEqual(apart);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
