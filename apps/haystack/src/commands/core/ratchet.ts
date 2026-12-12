// hs ratchet (NS-295: one file per command, NS-382: the directory is the registry).

import { one, check } from "../kit.ts";
import { pinlikeRun } from "./_pinlike.ts";
import type { Command } from "../registry.ts";

export const command: Command = {
  name: "ratchet",
  group: "core",
  order: 90,
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["adopt", "update", "run", "trend"],
  summary: "one ratchet: its definition, baseline and last reading; add, remove, run, --update",
  usage: ["ratchet [--grep PATTERN]   the ratchets (those that match)", "ratchet NAME [--json]", "ratchet NAME --run", "ratchet NAME --update", "ratchet NAME --adopt   (replace a lost baseline with today's value)", "ratchet NAME --trend [--json]       its readings by revision", "ratchet add NAME --command C [--compare nonincreasing|nondecreasing] [--apply]", "ratchet remove NAME [--apply]   take it out of .haystack; its baseline file stays, and is named (refused while a gate requires it)"],
  reads: ["config", "readings"],
  beyond: ["check runs"],
  examples: ["ratchet tests_haystack", "ratchet tests_haystack --trend", "ratchet add NAME --command \"grep -rc TODO src\""],
  see: ["ratchets", "measure"],
  antonym: "ratchet remove NAME (takes it out of .haystack; its baseline file stays, and is named)",
  run: pinlikeRun,
};
