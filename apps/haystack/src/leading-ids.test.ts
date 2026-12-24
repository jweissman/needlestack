import { expect, test } from "bun:test";
import { leadingIds } from "./landing-record.ts";

const ns = new Set(["NS"]);

test("NS-510: a commit subject's leading ids, separated by commas, and, & or spaces alone; not mid-sentence", () => {
  expect(leadingIds("NS-504 NS-505 NS-507: the skeleton types every field", ns)).toEqual(["NS-504", "NS-505", "NS-507"]);
  expect(leadingIds("NS-1, NS-2 and NS-3: x", ns)).toEqual(["NS-1", "NS-2", "NS-3"]);
  expect(leadingIds("NS-1 & NS-2: x; NS-3: y", ns)).toEqual(["NS-1", "NS-2", "NS-3"]);
  expect(leadingIds("fix NS-4: mid-sentence", ns)).toEqual([]);
  expect(leadingIds("NS-5 is the reason: no list", ns)).toEqual([]);
  expect(leadingIds("OR-1 NS-6: another prefix is not ours", ns)).toEqual(["NS-6"]);
});
