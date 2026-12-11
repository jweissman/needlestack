// hs health (NS-295: one file per command, NS-382: the directory is the registry).

import { basename } from "node:path";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function healthRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { projectHealth, renderHealth } = await import("../../health.ts");
  const { items: _, ...h } = await projectHealth(ctx.root, ctx.config);
  const { renderHealthColor } = await import("../../health.ts");
  // Each reading is kept (one per revision), so the meter has a trend.
  const { readings, recordReading, series } = await import("../../measure.ts");
  if (h.word !== "unknown") recordReading(ctx.root, { kind: "measure", name: "health", at: new Date().toISOString(), revision: ctx.revision, value: h.score, cached: false });
  const trend = series(readings(ctx.root, { kind: "measure", name: "health" }), 16).map((x) => x.value);
  const mission = await (await import("../../news.ts")).missionHead(ctx);
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  if (mission && !json) console.log(`${mission.line}\n`);
  console.log(
    json
      ? JSON.stringify(mission ? { mission, ...h, trend } : { ...h, trend }, null, 2)
      : color
        ? renderHealthColor(h, basename(ctx.root), { trend, explain: o.flags.has("explain"), width: process.stdout.columns })
        : `${renderHealth(h, basename(ctx.root))}\n\n  defects: defect and friction items by priority · features: delivered, and proven by pins · debt: debt items, slipped ratchets, untriaged notes · cold: newcomer journeys`,
  );
  return 0;
}

export const command: Command = {
  name: "health",
  group: "people",
  order: 10,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["explain"],
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the meter: defects, features, debt and newcomers, from the register, pins, ratchets, notes",
  flags: ["explain"],
  usage: ["health [--json]                       the meter: defects, features and debt, from the register, pins, ratchets, notes"],
  reads: ["items", "atlas", "pins", "notes", "readings"],
  beyond: ["cold reports"],
  run: healthRun,
};
