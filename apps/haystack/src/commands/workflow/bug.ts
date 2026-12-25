import type { Call, Command } from "../registry.ts";

export const command: Command = {
  name: "bug",
  group: "workflow",
  family: "register",
  order: 6,
  mode: "write",
  summary: "say what is wrong, and it is an item in the register",
  aliases: ["defect"],
  booleans: ["new"],
  undo: { "": "register set: a reason closes it; an item is never deleted" },
  usage: [
    "bug TEXT [--pri P] [--capability C] [--json]   file it at once: the next free ID, P2 unless --pri; the likeliest capabilities are named for you to choose",
    "    --new                             file it though an open item says nearly the same",
  ],
  reads: ["items"],
  acts: ["write files"],
  examples: ["bug \"the lamp flickers when the door shuts\""],
  see: ["feature", "note", "register"],
  run: async (call: Call) => (await import("./_said.ts")).file(call, "defect"),
};
