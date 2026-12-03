import { expect, test } from "bun:test";
import { Basket } from "../src/core/basket.ts";
import { total } from "../src/core/price.ts";

test("a basket counts what is added", () => {
  const b = new Basket().add("apple", 2).add("pear");
  expect(b.count()).toBe(3);
  expect(b.count("apple")).toBe(2);
});

test("adding nothing is refused", () => {
  expect(() => new Basket().add("plum", 0)).toThrow(/at least one/);
});

test("a dozen of one fruit is a tenth off", () => {
  expect(total(new Basket().add("apple", 12))).toBe(432);
  expect(total(new Basket().add("apple", 11))).toBe(440);
});
