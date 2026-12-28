// NS-148: every view names its population the same way. "Work items" are not initiatives; "defects" are defects
// and friction, and every label says both.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { verify } from "./verify.ts";
import { punchlist, renderPunchlist } from "./punchlist.ts";
import { defectsLabel } from "./register-item.ts";
import { readRegister } from "./register.ts";

const root = mkdtempSync(join(tmpdir(), "hs-populations-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("verify, the punchlist and the shelf count the same populations and say which (NS-148)", async () => {
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  writeFileSync(
    join(root, "register.md"),
    [
      "| id | what | kind | state | pri |",
      "| --- | --- | --- | --- | --- |",
      "| I-1 | an initiative | initiative | open | P1 |",
      "| X-1 | it breaks | defect | open | P1 |",
      "| X-2 | it chafes | friction | open | P2 |",
      "| X-3 | a feature | requirement | open | P2 |",
      "| X-4 | it broke | defect | closed | P2 |",
    ].join("\n") + "\n",
  );
  const config = { register: { sources: ["register.md"] } } as unknown as HaystackConfig;
  const v = await verify({ root, runner: "test", revision: "abc1234", config });
  // The initiative is not a work item; friction is counted with defects.
  expect(v.stats).toMatchObject({ items: 4, open: 3, openDefects: 2 });
  const list = punchlist((await readRegister(root, config.register)).items);
  expect(list.map((p) => p.item.id).sort()).toEqual(["X-1", "X-2"]);
  expect(renderPunchlist(list).split("\n")[0]).toStartWith("PUNCHLIST  2 open defects and friction");
  expect(renderPunchlist([])).toBe("PUNCHLIST  no open defects or friction");
  expect(defectsLabel(1)).toBe("1 open defect or friction");
});
