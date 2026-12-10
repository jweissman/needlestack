// hs metric (NS-295: one file per command, NS-382: the directory is the registry).

import { pinlikeRun } from "./_pinlike.ts";
import type { Command } from "../registry.ts";

export const command: Command = {
  name: "metric",
  group: "core",
  order: 110,
  mode: "plan",
  summary: "the old name for measure NAME: [metric.NAME] and metric add still work",
  booleans: ["adopt", "update", "run"],
  usage: ["metric NAME ...", "metric add NAME --command C [--apply]"],
  reads: ["config", "readings"],
  hidden: true,
  run: pinlikeRun,
};
