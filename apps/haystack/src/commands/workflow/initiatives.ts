// hs initiatives (NS-437): each standing delta against its target, for the running sprint.

import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function initiativesRun(call: Call): Promise<number | undefined> {
  const { o, json, action: word } = call;
  if (word !== undefined && json) throw new Error("--json takes no word here: hs initiatives --json has all of them");
  const ctx = await call.context();
  const I = await import("../../initiatives.ts");
  const S = await import("../../sprint.ts");
  const { readings } = await import("../../measure.ts");
  const declared = Object.keys(ctx.config.initiative ?? {});
  if (!declared.length) {
    if (json) return console.log(JSON.stringify({ sprint: null, initiatives: [], missedTwice: [] }, null, 2)), 0;
    console.log("INITIATIVES  none declared: [initiative.NAME] in .haystack (docs/haystack/initiatives.md)");
    return 0;
  }
  const sprints = S.readSprints(ctx.root, ctx.config);
  const wanted = one(o, "sprint");
  const sp = wanted ? sprints.find((s) => s.id === wanted) : (S.currentSprint(ctx.root, ctx.config) ?? sprints.filter((s) => !s.closed).at(-1));
  if (!sp) {
    console.log(wanted ? `INITIATIVES  there is no sprint ${wanted}` : "INITIATIVES  no sprint is running: hs sprint plan --apply starts one");
    return 0;
  }
  const js = I.judgeAll(ctx.config, sp, readings(ctx.root));
  const twice = I.missedTwice(ctx.config, sprints, readings(ctx.root));
  if (json) return console.log(JSON.stringify({ sprint: sp.id, start: sp.start, initiatives: js, missedTwice: twice }, null, 2)), 0;
  const whole = o.flags.has("all");
  if (word === undefined && whole) {
    console.log(`INITIATIVES ${sp.id}  ${sp.start} → ${sp.end}`);
    for (const j of js) console.log(`  ${j.verdict === "met" ? "✓" : j.verdict === "missed" ? "✗" : "?"} ${I.describe(j)}${twice.includes(j.initiative) ? "  · missed two sprints running" : ""}`);
    return 0;
  }
  const L = await import("../../lists.ts");
  const { show } = await import("../../frame.ts");
  return show(word === undefined ? L.initiativesFrame(ctx.root, sp, js, twice) : L.initiativesWord(ctx.root, word, js, I.describe, whole), command);
}

export const command: Command = {
  name: "initiatives",
  group: "workflow",
  family: "register",
  order: 76,
  mode: "show",
  booleans: ["all"],
  aspects: { missed: "here", unknown: "here", met: "here" },
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the standing deltas: each initiative's change this sprint against its per-sprint target",
  usage: [
    "initiatives [--sprint S-N] [--json]   each [initiative.NAME] this sprint: met, missed or unknown (no reading at the start is never a pass)",
    "initiatives [missed|unknown|met] [--all]   those, each with the measure at the start, now, the delta and the one needed",
    "initiatives --all                     every one in full",
  ],
  reads: ["config"],
  facts: ["reading", "sprint_item"],
  run: initiativesRun,
};
