// hs agents (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../registry.ts";

async function agentsRun(call: Call): Promise<number | undefined> {
  const ctx = await call.context();
  (await import("../_bare.ts")).agentsOverview(ctx);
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
