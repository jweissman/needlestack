import { IDEAS } from "../texts.ts";
import type { Command } from "../registry.ts";

async function ideasRun(): Promise<number | undefined> {
  console.log(IDEAS);
  return 0;
}

export const command: Command = {
  name: "ideas",
  aliases: ["concepts"],
  group: "people",
  family: "adoption",
  order: 80,
  mode: "show",
  hidden: true, // folded (NS-839)
  now: "help ideas",
  summary: "the ideas: register, pin, ratchet, boundary, measure, gate, task",
  usage: ["ideas"],
  context: false,
  examples: ["ideas"],
  see: ["help", "tutor"],
  run: ideasRun,
};
