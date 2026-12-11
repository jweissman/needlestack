// hs capabilities (NS-295: one file per command, NS-382: the directory is the registry).

import { catalog } from "../../capabilities.ts";
import type { Call, Command } from "../registry.ts";

async function capabilitiesRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const all = catalog(ctx.config);
  if (json) console.log(JSON.stringify(all, null, 2));
  else for (const c of all) console.log(`${c.name.padEnd(16)} ${c.permissions.join(",").padEnd(36)} ${c.description}`);
  return 0;
}

export const command: Command = {
  name: "capabilities",
  group: "plumbing",
  order: 40,
  mode: "show",
  summary: "what this repository can do",
  usage: ["capabilities [--json]"],
  reads: ["config"],
  examples: ["capabilities", "capabilities --json"],
  see: ["explain", "run", "support"],
  run: capabilitiesRun,
};
