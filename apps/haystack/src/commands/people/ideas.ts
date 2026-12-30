import type { Command } from "../registry.ts";

export const command: Command = {
  name: "ideas",
  aliases: ["concepts"],
  group: "people",
  family: "adoption",
  order: 80,
  mode: "show",
  hidden: true,
  gone: "help ideas",
  summary: "the ideas: register, pin, ratchet, boundary, measure, gate, task",
  usage: ["ideas"],
  context: false,
  examples: ["ideas"],
  see: ["help", "tutor"],
  // Never reached: hs help ideas prints them (cli.ts).
  run: async () => 2,
};
