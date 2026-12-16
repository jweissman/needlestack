import { expect, test } from "bun:test";
import { collecting, collector, entering, observed, observing, policyOf, sealed } from "./observation.ts";

test("a context observes unless it collects explicitly; run:false and a sealed context stay observing (NS-614)", () => {
  expect(policyOf({})).toBe("observe");
  expect(policyOf({ run: false })).toBe("observe");
  expect(policyOf({ policy: "collect", run: false })).toBe("observe");
  expect(observing(observed({}))).toBe(true);
  expect(observing(collecting({ policy: "observe" as const, run: false }))).toBe(false);
  expect(observing(collecting(sealed({})))).toBe(true);
});

test("the way into a collecting command collects for a bare context and leaves an observing one alone", () => {
  expect(observing(entering({}))).toBe(false);
  expect(observing(entering(observed({})))).toBe(true);
  expect(observing(entering({ run: false }))).toBe(true);
  expect(observing(entering(sealed({})))).toBe(true);
});

test("a collector refuses to start under observe, and starts under collect", () => {
  expect(() => collector(observed({}), "pin demo", () => 1)).toThrow(/reads observe and never collect/);
  expect(() => collector({}, "pin demo", () => 1)).toThrow(/reads observe and never collect/);
  expect(collector(collecting({}), "pin demo", () => 1)).toBe(1);
});
