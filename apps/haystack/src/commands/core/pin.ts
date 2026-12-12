// hs pin (NS-295: one file per command, NS-382: the directory is the registry).

import { one, check } from "../kit.ts";
import { pinlikeRun } from "./_pinlike.ts";
import type { Command } from "../registry.ts";

export const command: Command = {
  name: "pin",
  group: "core",
  order: 70,
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["adopt", "update", "run"],
  summary: "one pin: its definition and last reading; add, remove, run",
  usage: ["pin [--grep PATTERN]   the pins (those that match)", "pin NAME [--json]", "pin NAME --run", "pin add NAME --command C [--description D] [--inputs \"glob,glob\"] [--apply]", "pin remove NAME [--apply]   take it out of .haystack (dry run unless --apply); refused while a gate requires it"],
  reads: ["config", "readings"],
  beyond: ["check runs"],
  examples: ["pin NAME", "pin add NAME --command \"bun test x.test.ts\""],
  see: ["pins", "validate", "atlas"],
  antonym: "pin remove NAME (takes it out of .haystack; refused while a gate requires it)",
  run: pinlikeRun,
};
