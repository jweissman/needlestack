import { pinlikeRun } from "./_pinlike.ts";
import type { Command } from "../registry.ts";

export const command: Command = {
  name: "ratchet",
  group: "core",
  family: "proof",
  order: 90,
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["adopt", "update", "run", "trend"],
  hidden: true, // folded (NS-839)
  now: "ratchets [NAME]",
  summary: "one ratchet: its definition, baseline and last reading; add, remove, run, --update",
  undo: { add: "ratchet remove: takes it out of .haystack; its baseline file stays, and is named" },
  usage: ["ratchet [--grep PATTERN]   the ratchets (those that match)", "ratchet NAME [--json]", "ratchet NAME --run", "ratchet NAME --update", "ratchet NAME --adopt   (replace a lost baseline with today's value)", "ratchet NAME --trend [--json]       its readings by revision", "ratchet add NAME --command C [--compare nonincreasing|nondecreasing] [--apply]", "ratchet remove NAME [--apply]   take it out of .haystack; its baseline file stays, and is named (refused while a gate requires it)"],
  reads: ["config", "readings"],
  acts: ["write files", "run what .haystack declares"],
  examples: ["ratchet tests_haystack", "ratchet tests_haystack --trend", "ratchet add NAME --command \"grep -rc TODO src\""],
  see: ["ratchets", "measure"],
  run: pinlikeRun,
};
