// Moved from test/gates.test.ts when needle was frozen (NS-387).
import { expect, test } from "bun:test";
import { summed } from "./dashboard.ts";

test("the dashboard adds a split ratchet's parts: tests_haystack and tests_pals are the tests (NS-342)", () => {
  const r = (name: string, reading: number, baseline: number, values: number[]) => ({ name, reading, baseline, values });
  expect(summed([r("tests_haystack", 269, 269, [260, 269]), r("tests_pals", 95, 95, [90, 94, 95])], "tests")).toEqual({ name: "tests", reading: 364, baseline: 364, values: [354, 364] });
  expect(summed([r("tests", 3, 3, [])], "tests")?.reading).toBe(3);
  expect(summed([], "tests")).toBeUndefined();
});
