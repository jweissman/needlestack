import { expect, test } from "bun:test";
import { census, roads, sail } from "../src/route.ts";

test("a road joins two towns", () => expect(roads("a", "b")).toEqual(["a", "b"]));
test("a ship reaches a port", () => expect(sail("x")).toBe("x by sea"));
test("census shard 1", () => expect(census(1)).toEqual([1, 3]));
test("census shard 2", () => expect(census(2)).toEqual([2, 4]));
