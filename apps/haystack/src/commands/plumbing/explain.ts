// hs explain (NS-295: one file per command, NS-382: the directory is the registry).

import { EXPLAIN_SCHEMA, explain } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function explainRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  if (action) return explain(ctx, action, json);
  (await import("../_bare.ts")).explainOverview(ctx, json);
  return 0;
}

export const command: Command = {
  name: "explain",
  group: "plumbing",
  order: 50,
  mode: "show",
  summary: "which definition of a capability wins, and why",
  usage: ["explain NAME [--json]                 which definition wins and why"],
  plumbing: { schema: EXPLAIN_SCHEMA, json: "object", exits: { 0: "the capability was found and explained", 1: "no capability by that name", 2: "not a use of the command, or hs failed (a message on stderr)" }, probe: ["explain", "verify"] },
  reads: ["config"],
  examples: ["explain verify", "explain repo:test --json"],
  see: ["capabilities", "run", "support"],
  run: explainRun,
};
