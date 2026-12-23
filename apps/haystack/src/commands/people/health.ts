import { basename } from "node:path";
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
  if (mission && !json) console.log(`${mission.line}\n`);
  const color = (await import("../../style.ts")).colourOn();
  console.log(
    json
      ? JSON.stringify(mission ? { mission, ...h, trend } : { ...h, trend }, null, 2)
      : color
        ? renderHealthColor(h, basename(ctx.root), { trend, explain: o.flags.has("explain"), width: process.stdout.columns })
        : renderHealth(h, basename(ctx.root)),
  );
  if (!json) console.log(`\n  more      hs health ${Object.keys(command.aspects!).join(" · ")}`);
  return 0;
}

export const command: Command = {
  name: "health",
  group: "people",
  family: "status",
  order: 10,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["explain"],
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the meter: defects, features, debt and newcomers, from the register, pins, ratchets, notes",
  flags: ["explain"],
  usage: ["health [--explain] [--json]           four parts, what each counts, and how to have one judged that is not (--explain: the shares, in colour too)"],
  examples: ["health", "health --explain", "health --json"],
  aspects: { defects: "punchlist", features: "atlas", debt: "register --kind debt --state open", newcomers: "help cold" },
  see: ["stats", "next", "register"],
  reads: ["items", "atlas", "pins", "notes", "readings"],
  beyond: ["cold reports"],
  run: healthRun,
};
