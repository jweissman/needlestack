import { test, expect } from "bun:test";
import { tokens } from "../src/tok.ts";
test("tokenizer > splits words", () => expect(tokens("a b")).toEqual(["a", "b"]));
