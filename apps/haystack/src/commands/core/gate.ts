// hs gate (NS-295: one file per command, NS-382: the directory is the registry).

import { one, runCapability, check } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function gateRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const name = o.words[1];
  // `mission` is the active mission's targets as an ad-hoc gate (NS-433), unless [gate.mission] is declared.
  if (name === "mission" && ctx.config.missions && !ctx.config.gate?.mission) {
    const M = await import("../../missions.ts");
    const row = await M.activeRow(ctx.root, M.requireMissions(ctx));
    const { brief } = await M.readBrief(ctx.root, M.requireMissions(ctx), row);
    return runCapability(M.withMissionGate(ctx, row.id, brief.targets), "gate", { ...o, values: new Map([...o.values, ["input", ["name=mission"]]]) });
  }
  if (name === "mission" && !ctx.config.missions && !ctx.config.gate?.mission) throw new Error("missions are not configured: add [missions] to .haystack, and a mission to it (hs mission new N --apply)");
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
  usage: ["gate [NAME] [--json]                  list the gates, or run [gate.NAME] (verify is the default gate; `gate mission` runs the active mission's targets)"],
  reads: ["verify", "config"],
  run: gateRun,
};
