import { expect, test } from "bun:test";
import { collecting, collector, observed, observing, policyOf } from "./observation.ts";

test("a context collects unless it observes; run:false is the same policy", () => {
  expect(policyOf({})).toBe("collect");
  expect(policyOf({ run: false })).toBe("observe");
  expect(observing(observed({}))).toBe(true);
  expect(observing(collecting({ policy: "observe" as const, run: false }))).toBe(false);
});

test("a collector refuses to start under observe, and starts under collect", () => {
  expect(() => collector(observed({}), "pin demo", () => 1)).toThrow(/reads observe and never collect/);
  expect(collector({}, "pin demo", () => 1)).toBe(1);
});
