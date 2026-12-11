// hs ideas (NS-295: one file per command, NS-382: the directory is the registry).

import { IDEAS } from "../texts.ts";
import type { Call, Command } from "../registry.ts";

async function ideasRun(call: Call): Promise<number | undefined> {
  console.log(IDEAS);
  return 0;
}

export const command: Command = {
  name: "ideas",
  aliases: ["concepts"],
  group: "people",
  order: 80,
  mode: "show",
  summary: "the ideas: register, pin, ratchet, boundary, measure, gate, task",
  usage: ["ideas"],
  context: false,
  examples: ["ideas"],
  see: ["help", "tutor"],
  run: ideasRun,
};
