import { collecting } from "../../observation.ts";
import { RECEIPT_SCHEMA, runCapability } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";

async function gateRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = collecting(await call.context());
  const name = o.words[1];
  // `mission` is the active mission's targets as an ad-hoc gate (NS-433), unless [gate.mission] is declared.
  if (name === "mission" && ctx.config.missions && !ctx.config.gate?.mission) {
    const M = await import("../../missions.ts");
    const row = await M.activeRow(ctx.root, M.requireMissions(ctx));
    const { brief } = await M.readBrief(ctx.root, M.requireMissions(ctx), row);
    return runCapability(M.withMissionGate(ctx, row.id, brief), "gate", { ...o, values: new Map([...o.values, ["input", ["name=mission"]]]) });
  }
  if (name === "mission" && !ctx.config.missions && !ctx.config.gate?.mission) throw new Error("missions are not configured: add [missions] to .haystack, and a mission to it (hs mission new N --apply)");
  // NS-693: this judges the lane as it is; what a landing refuses is told only by stacking it on trunk.
  if (name === "land" && !json && (await (await import("../../lanes.ts")).laneHere(call.root).catch(() => undefined))) console.error("hs: this gates the lane alone; hs land --dry-run gates it stacked on trunk and says what a landing would refuse (a clash, an item outside the sprint)");
  if (name) return runCapability(ctx, "gate", { ...o, values: new Map([...o.values, ["input", [`name=${name}`]]]) });
  const { gates } = await import("../../requirements.ts");
  const all = gates(ctx.config);
  if (o.flags.has("json")) console.log(JSON.stringify({ schema: RECEIPT_SCHEMA, ...all }, null, 2));
  else for (const [n, g] of Object.entries(all)) console.log(`${n.padEnd(12)} ${g.requires.join(", ")}${g.description ? ` · ${g.description}` : ""}`);
  return 0;
}

export const command: Command = {
  name: "gate",
  group: "core",
  family: "proof",
  order: 140,
  mode: "check",
  summary: "list the gates, or run one (verify is the default gate)",
  usage: ["gate [NAME] [--json]                  list the gates, or run [gate.NAME] (verify is the default gate; `gate mission` runs the active mission's targets)"],
  // `gate --json` lists the gates as one object (the schema beside the gate names); `gate NAME --json` is the receipt stream.
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS, probe: ["gate", "verify"] },
  reads: ["verify", "config"],
  examples: ["gate", "gate land"],
  see: ["verify", "land", "release"],
  acts: ["run what .haystack declares"],
  run: gateRun,
};
