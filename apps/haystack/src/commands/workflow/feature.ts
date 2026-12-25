import type { Call, Command } from "../registry.ts";

export const command: Command = {
  name: "feature",
  group: "workflow",
  family: "register",
  order: 7,
  mode: "write",
  summary: "say what it should do, and it is an item in the register",
  booleans: ["new"],
  undo: { "": "register set: a reason closes it; an item is never deleted" },
  usage: [
    "feature TEXT [--pri P] [--capability C] [--json]   file it at once: the next free ID, P2 unless --pri; the likeliest capabilities are named for you to choose",
    "    --new                             file it though an open item says nearly the same",
  ],
  reads: ["items"],
  acts: ["write files"],
  examples: ["feature \"the lamp can be dimmed\""],
  see: ["bug", "note", "register"],
  run: async (call: Call) => (await import("./_said.ts")).file(call, "feature"),
};
