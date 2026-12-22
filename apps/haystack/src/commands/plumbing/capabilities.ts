import { catalog } from "../../capabilities.ts";
import type { Call, Command } from "../registry.ts";

/** 1 was never printed: before NS-469 --json was a bare array. */
const CAPABILITIES_SCHEMA = 1;

async function capabilitiesRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const all = catalog(ctx.config);
  if (json) console.log(JSON.stringify({ schema: CAPABILITIES_SCHEMA, capabilities: all }, null, 2));
  else for (const c of all) console.log(`${c.name.padEnd(16)} ${c.permissions.join(",").padEnd(36)} ${c.description}`);
  return 0;
}

export const command: Command = {
  name: "capabilities",
  group: "plumbing",
  family: "programs",
  order: 40,
  ids: { "": "capabilities.name" },
  mode: "show",
  summary: "what this repository can do",
  usage: ["capabilities [--json]"],
  plumbing: { schema: CAPABILITIES_SCHEMA, json: "object", exits: { 0: "the list was written", 2: "not a use of the command, or hs failed (a message on stderr)" } },
  reads: ["config"],
  examples: ["capabilities", "capabilities --json"],
  see: ["explain", "run", "support"],
  run: capabilitiesRun,
};
