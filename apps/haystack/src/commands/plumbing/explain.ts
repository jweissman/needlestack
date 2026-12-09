// hs explain (NS-295: one file per command, NS-382: the directory is the registry).

import { explain } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function explainRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  if (action) return explain(ctx, action, json);
  return undefined;
}

export const command: Command = {
  name: "explain",
  group: "plumbing",
  order: 50,
  mode: "show",
  summary: "which definition of a capability wins, and why",
  usage: ["explain NAME [--json]                 which definition wins and why"],
  reads: ["config"],
  run: explainRun,
};
