// hs agents (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

/** The declared profiles, or how to declare one. */
async function agentsRun(call: Call): Promise<number | undefined> {
  const list = Object.entries((await call.context()).config.agent ?? {});
  if (!list.length) console.log('no agent profiles declared: [agent.NAME] command = ["…"] in .haystack declares one');
  else console.log(list.map(([n, p]) => `${n.padEnd(10)} ${p.command[0]!.padEnd(8)} gates: ${(p.gates ?? []).join(", ") || "none"} · ${p.description ?? ""}`).join("\n"));
  return 0;
}

export const command: Command = {
  name: "agents",
  group: "agents",
  order: 10,
  mode: "show",
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "the declared agent profiles",
  usage: ["agents                                declared agent profiles"],
  reads: ["config"],
  run: agentsRun,
};
