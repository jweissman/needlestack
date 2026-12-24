import type { Command } from "../registry.ts";

export const command: Command = {
  name: "streams",
  group: "workflow",
  family: "register",
  order: 70,
  ids: { "": "streams.name" },
  mode: "show",
  booleans: ["all"],
  aspects: { unsorted: "here" },
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the work streams and how many items each holds",
  usage: [
    "streams [--json]                      the work streams and how many items each has open",
    "streams [NAME] [--all]                one stream's open items and the selector that picks them; unsorted: what none picks",
    "streams --all                         every stream with its selector",
  ],
  reads: ["items", "config"],
  run: async (call) => (await import("./_sprint.ts")).sprintRun(call),
};
