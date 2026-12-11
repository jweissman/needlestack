// hs stats (NS-295: one file per command, NS-382: the directory is the registry).

import { MOVES } from "../moves.ts";
import { one, register } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const STATS_SCHEMA = 1;

async function statsRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { stats, render } = await import("../../stats.ts");
  const { projectHealth } = await import("../../health.ts");
  const s = await stats(ctx, { windowDays: one(o, "days") ? Number(one(o, "days")) : undefined });
  const { phase } = await import("../../phase.ts");
  const { items: _, ...health } = await phase("reading health: pins, notes, cold reports", () => projectHealth(ctx.root, ctx.config));
  // NS-434: when missions are configured, the mission leads (a `mission` field, or the first line); otherwise nothing changes.
  const mission = await (await import("../../news.ts")).missionHead(ctx);
  if (json) console.log(JSON.stringify(mission ? { schema: STATS_SCHEMA, mission, ...s, health } : { schema: STATS_SCHEMA, ...s, health }, null, 2));
  else {
    const { summary, SECTIONS } = await import("../../stats.ts");
    const S = await import("../../sprint.ts");
    const sp = S.currentSprint(ctx.root, ctx.config);
    const day = sp ? Math.max(1, Math.ceil((Date.now() - Date.parse(sp.start)) / 86_400_000)) : 0;
    const span = sp ? Math.round((Date.parse(sp.end) - Date.parse(sp.start)) / 86_400_000) : 0;
    const sprint = sp ? `${sp.id} day ${Math.min(day, span || day)} of ${span || "?"}` : undefined;
    const ready = mission ? { ...mission.holding, what: `mission ${mission.name ?? mission.id}` } : undefined;
    // `plan` is the old word for the sprint section (NS-512): it still runs, and is not listed.
    const section = call.action === "plan" ? "sprint" : call.action;
    // NS-485: the summary by default; a section, or all of them, on request. The health meter lives in hs health.
    if (!section) console.log(summary(s, { ...(sprint ? { sprint } : {}), ...(ready ? { ready } : {}) }));
    else if (section === "all") console.log(render(s, undefined, undefined, { full: o.flags.has("full") }));
    else if ((SECTIONS as readonly string[]).includes(section)) console.log(render(s, undefined, [section as (typeof SECTIONS)[number]], { full: o.flags.has("full") }));
    else {
      console.error(`hs stats: no section "${section}": ${SECTIONS.join(", ")}, ${MOVES.filter((m) => m.host === "stats").map((m) => m.word).join(", ")} or all`);
      return 2;
    }
  }
  return 0;
}

export const command: Command = {
  name: "stats",
  group: "core",
  order: 20,
  mode: "show",
  summary: "where things stand: open work, flow, plan, blockers, the last gates",
  usage: ["stats [SECTION] [--days N] [--full] [--json]   where things stand, in a few lines; SECTION (register, sprint, gates, evidence, recent, all)", "                                      shows that part in full (reads only: never runs a gate)", "stats news|attention|health|doctor    what changed, what needs you, the meter, the checks: each the command it was, with its flags"],
  plumbing: { schema: STATS_SCHEMA, json: "object", exits: { 0: "the report was written", 2: "hs failed (a message on stderr)" } },
  booleans: ["full"],
  reads: ["summary", "items", "sprint"],
  beyond: ["history", "receipts", "health"],
  examples: ["stats", "stats register", "stats --days 14"],
  see: ["next", "repo", "register"],
  run: statsRun,
};
