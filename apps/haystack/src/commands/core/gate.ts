// hs gate (NS-295: one file per command, NS-382: the directory is the registry).

import { one, runCapability, check } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function gateRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const name = o.words[1];
  if (name) return runCapability(ctx, "gate", { ...o, values: new Map([...o.values, ["input", [`name=${name}`]]]) });
  const { gates } = await import("../../gate.ts");
  const all = gates(ctx.config);
  if (o.flags.has("json")) console.log(JSON.stringify(all, null, 2));
  else for (const [n, g] of Object.entries(all)) console.log(`${n.padEnd(12)} ${g.requires.join(", ")}${g.description ? ` · ${g.description}` : ""}`);
  return 0;
}

export const command: Command = {
  name: "gate",
  group: "core",
  order: 140,
  mode: "check",
  summary: "list the gates, or run one (verify is the default gate)",
  usage: ["gate [NAME] [--json]                  list the gates, or run [gate.NAME] (verify is the default gate)"],
  reads: ["verify", "config"],
  run: gateRun,
};
