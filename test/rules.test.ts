import { expect, test } from "bun:test";
import { ruleSpecs } from "../scripts/rules.ts";

test("the quick run holds the specs a new command was refused by, and few beside them (NS-1052)", async () => {
  const specs = await ruleSpecs();
  // hs list met these one at a time, some three minutes each (S-50).
  for (const f of ["frame", "reports-at-size", "warehouse", "commands/asks", "commands/registry", "commands/reach"]) expect(specs).toContain(`apps/haystack/src/${f}.test.ts`);
  for (const f of ["e2e/advice.e2e.test.ts", "test/unread.test.ts"]) expect(specs).toContain(f);
  // One in ten at most, or it is the suite under another name.
  expect(specs.length).toBeLessThanOrEqual(30);
  expect(specs).not.toContain("apps/haystack/src/land.test.ts");
});
