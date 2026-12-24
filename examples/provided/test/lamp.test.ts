import { expect, test } from "bun:test";
import { lamp } from "../src/lamp.ts";

test.todo("the lamp stays lit in a draught", () => expect(lamp(true).lit).toBe(true));
