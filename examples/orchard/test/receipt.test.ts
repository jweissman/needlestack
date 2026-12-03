import { expect, test } from "bun:test";
import { Basket } from "../src/core/basket.ts";
import { load, save } from "../src/store/save.ts";
import { receipt } from "../src/ui/receipt.ts";

test("a receipt lists each fruit and the total", () => {
  const r = receipt(new Basket().add("pear", 2).add("apple"));
  expect(r.split("\n")).toHaveLength(3);
  expect(r).toContain("$1.50");
});

test("a basket saved is the same basket loaded", () => {
  const b = new Basket().add("quince").add("plum", 4);
  expect(save(load(save(b)))).toBe(save(b));
});
