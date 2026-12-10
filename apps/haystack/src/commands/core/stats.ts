// hs stats (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import { one, register } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const STATS_SCHEMA = 1;

async function statsRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { stats, render } = await import("../../stats.ts");
  const { projectHealth, healthLine } = await import("../../health.ts");
  const s = await stats(ctx, { windowDays: one(o, "days") ? Number(one(o, "days")) : undefined });
  const { phase } = await import("../../phase.ts");
  const { items: _, ...health } = await phase("reading health: pins, notes, cold reports", () => projectHealth(ctx.root, ctx.config));
  // NS-434: when missions are configured, the mission leads (a `mission` field, or the first line); otherwise nothing changes.
  const mission = await (await import("../../news.ts")).missionHead(ctx);
  if (json) console.log(JSON.stringify(mission ? { schema: STATS_SCHEMA, mission, ...s, health } : { schema: STATS_SCHEMA, ...s, health }, null, 2));
  else {
    const lines = render(s).split("\n");
    if (mission) lines.unshift(mission.line);
    // The meter goes under the title: the first thing to know is how the project is.
    lines.splice(mission ? 2 : 1, 0, `  health     ${healthLine(health)} — hs health`);
    // And the sprint, if one runs: how far each stream has got.
    const S = await import("../../sprint.ts");
    const sp = S.currentSprint(ctx.root, ctx.config);
    if (sp) {
      const facts = await readRegister(ctx.root, ctx.config.register);
      const prog = S.progress(sp, facts.items);
      lines.splice(mission ? 3 : 2, 0, `  sprint     ${sp.id} to ${sp.end} · ${prog.map((p) => `${p.stream} ${p.done}/${p.total}`).join(" · ")} — hs sprint`);
    }
    console.log(lines.join("\n"));
  }
  return 0;
}

export const command: Command = {
  name: "stats",
  group: "core",
  order: 20,
  mode: "show",
  summary: "where things stand: open work, flow, plan, blockers, the last gates",
  usage: ["stats [--days N] [--json]             what is happening: register, flow, plan, blockers, gates (reads only: never runs a gate;", "                                      a slow step says so on stderr, HS_PHASES=all shows every step)"],
  plumbing: { schema: STATS_SCHEMA, json: "object", exits: { 0: "the report was written", 2: "hs failed (a message on stderr)" } },
  reads: ["summary", "items", "sprint"],
  beyond: ["history", "receipts", "health"],
  run: statsRun,
};
