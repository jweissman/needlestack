import type { Command } from "../registry.ts";

export const command: Command = {
  name: "metric",
  group: "core",
  family: "proof",
  order: 110,
  mode: "plan",
  reads: ["config"],
  summary: "the old name for measure NAME: [metric.NAME] and metric add still work",
  booleans: ["adopt", "update", "run"],
  usage: ["metric NAME"],
  hidden: true,
  gone: "measure",
  // Never reached: the name is refused, and hs measure has the code.
  run: async () => 2,
};
