import { expect, test } from "bun:test";
import type { Command } from "../apps/haystack/src/commands/registry.ts";
import { formsOf, unused } from "./unused.ts";

const command = (name: string, usage: string[], more: Partial<Command> = {}) => ({ name, usage, ...more }) as Command;
const lamp = command("lamp", ["lamp [ID] [--json]   the lamps", "lamp add NAME [--apply]"], { aspects: { broken: "here", shades: "shade" } });
const shade = command("shade", ["shade fit|trim NAME"]);

test("what a command does is its name where that is a use, and each word it answers itself; a word another command answers is that one's", () => {
  expect(formsOf(lamp)).toEqual(["lamp", "lamp add", "lamp broken"]);
  expect(formsOf(shade)).toEqual(["shade fit", "shade trim"]);
});

test("never used is said of a whole command once, and of each form of one that is used; a hidden command is left out", () => {
  const all = [lamp, shade, command("attic", ["attic"], { hidden: true })];
  expect(unused(all, new Map([["lamp", 40], ["lamp add", 2]]))).toEqual({ forms: 5, commands: ["shade"], never: ["lamp broken"], seldom: [{ form: "lamp add", runs: 2 }] });
});
