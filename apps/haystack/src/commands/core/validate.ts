import type { Command } from "../registry.ts";

export const command: Command = {
  name: "validate",
  group: "core",
  family: "proof",
  order: 130,
  mode: "check",
  hidden: true, // folded (NS-901)
  now: "check NAME",
  summary: "run the proofs the pins about an item, capability or aspect claim, and record them",
  usage: ["validate ITEM|CAPABILITY|ASPECT|all [--json]   hs check, of that part alone"],
  reads: ["pins"],
  acts: ["run what .haystack declares"],
  examples: ["validate NS-326", "validate all --json"],
  see: ["check", "pins"],
  // Bare, it counted what there was to validate: hs atlas shows it. It does not start hs check of everything, which takes minutes.
  run: async (call) => (await (call.action ? import("./check.ts") : import("./atlas.ts"))).command.run(call),
};
