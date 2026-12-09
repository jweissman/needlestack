// hs streams (NS-295: one file per command, NS-382: the directory is the registry).

import { sprintRun } from "./_sprint.ts";
import type { Command } from "../registry.ts";

export const command: Command = {
  name: "streams",
  group: "workflow",
  order: 70,
  mode: "show",
  summary: "the work streams and how many items each holds",
  usage: ["streams [--json]"],
  reads: ["items", "config"],
  run: sprintRun,
};
