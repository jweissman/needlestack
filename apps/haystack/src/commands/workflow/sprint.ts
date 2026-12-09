// hs sprint (NS-295: one file per command, NS-382: the directory is the registry).

import { one } from "../kit.ts";
import { sprintRun } from "./_sprint.ts";
import type { Command } from "../registry.ts";

export const command: Command = {
  name: "sprint",
  aliases: ["sprints"],
  group: "workflow",
  order: 80,
  mode: "plan",
  summary: "the running sprint; sprint plan and sprint cycle start and close one",
  usage: ["sprint [--json]", "sprint plan [--stream S] [--size N] [--apply]", "sprint cycle [--size N] [--apply] [--force]"],
  reads: ["items", "sprint", "notes", "nominations"],
  run: sprintRun,
};
