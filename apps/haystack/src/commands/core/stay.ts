import type { Call, Command } from "../registry.ts";

async function stayRun(call: Call): Promise<number | undefined> {
  if (call.action !== "stop" || call.o.words.length > 2) return undefined;
  const { folderOf, stop } = await import("../../stay-ask.ts");
  process.stdout.write(`${await stop(folderOf())}\n`);
  return 0;
}

export const command: Command = {
  name: "stay",
  group: "core",
  family: "adoption",
  order: 236,
  mode: "write",
  hidden: true,
  context: false,
  summary: "end the process that stays to answer sooner (hs help stays says what it is)",
  usage: ["stay stop                          end each one of yours, after what it is answering; HAYSTACK_STAYS=0 in the environment keeps it off"],
  acts: ["stop processes"],
  examples: ["stay stop"],
  undo: { "": "none needed: another starts when hs is asked twice within ten minutes" },
  see: ["update"],
  run: stayRun,
};
