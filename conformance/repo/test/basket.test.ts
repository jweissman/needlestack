import { expect, test } from "bun:test";
import { add, total } from "../src/core/basket";
test("adding a fruit counts it", () => expect(add([], "pear")).toHaveLength(1));
test("a total is a sum", () => expect(total([1, 2])).toBe(3));
