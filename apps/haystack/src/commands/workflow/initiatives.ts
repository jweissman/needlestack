// hs initiatives (NS-437): each standing delta against its target, for the running sprint.

import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function initiativesRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const I = await import("../../initiatives.ts");
  const S = await import("../../sprint.ts");
  const { readings } = await import("../../measure.ts");
  const declared = Object.keys(ctx.config.initiative ?? {});
  if (!declared.length) {
    console.log("no initiatives: add [initiative.NAME] measure = \"…\" per_sprint = \"-2%\" to .haystack (docs/haystack/initiatives.md)");
    return 0;
  }
  const sprints = S.readSprints(ctx.root, ctx.config);
  const wanted = one(o, "sprint");
  const sp = wanted ? sprints.find((s) => s.id === wanted) : (S.currentSprint(ctx.root, ctx.config) ?? sprints.filter((s) => !s.closed).at(-1));
  if (!sp) {
    console.log(wanted ? `no sprint ${wanted}` : "no sprint running: hs sprint plan --apply starts one");
    return 0;
  }
  const js = I.judgeAll(ctx.config, sp, readings(ctx.root));
  const twice = I.missedTwice(ctx.config, sprints, readings(ctx.root));
  if (json) return console.log(JSON.stringify({ sprint: sp.id, start: sp.start, initiatives: js, missedTwice: twice }, null, 2)), 0;
  console.log(`INITIATIVES ${sp.id}  ${sp.start} → ${sp.end}`);
  for (const j of js) console.log(`  ${j.verdict === "met" ? "✓" : j.verdict === "missed" ? "✗" : "?"} ${I.describe(j)}${twice.includes(j.initiative) ? "  · missed two sprints running" : ""}`);
  return 0;
}

export const command: Command = {
  name: "initiatives",
  group: "workflow",
  family: "register",
  order: 76,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the standing deltas: each initiative's change this sprint against its per-sprint target",
  usage: ["initiatives [--sprint S-N] [--json]   each [initiative.NAME]: the measure at the sprint's start, now, the delta and the one needed;", "                                      met, missed or unknown (no reading at the start is never a pass)"],
  reads: ["config"],
  beyond: ["readings", "sprint files"],
  run: initiativesRun,
};
