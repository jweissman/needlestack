import { expect, test } from "bun:test";
import { wick } from "../src/wick.ts";

test("a trimmed wick burns clean", () => expect(wick().trimmed).toBe(true));
