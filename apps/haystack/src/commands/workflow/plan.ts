// hs plan (NS-336): size a piece of work, find its register rows, propose the missing ones as a dry run. Reads only.

import { show } from "../../frame.ts";
import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function planRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const text = o.words.slice(1).join(" ").replace(/\s+/g, " ").trim();
  if (!text) {
    // Bare, like the other overviews: one line on how to use it, exit 0.
    return show({ name: "PLAN", about: 'nothing to size yet: hs plan "what you mean to do" finds its register rows and the next step', aspects: [] }, command);
  }
  const days = one(o, "days") ? Number(one(o, "days")) : undefined;
  if (days !== undefined && !(days > 0)) throw new Error("--days: expected a number of days above 0");
  const ctx = await call.context();
  const { planWork, renderPlan } = await import("../../plan-work.ts");
  const { readAtlas } = await import("../../facts.ts");
  const { revisionNow } = await import("../../revision.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const { atlas } = await readAtlas(ctx.root, ctx.config, facts.items);
  const report = await planWork(ctx.root, ctx.config, facts.items, atlas, text, { days, revision: revisionNow(ctx.root) });
  console.log(json ? JSON.stringify(report, null, 2) : renderPlan(report, o.flags.has("verbose")));
  return 0;
}

export const command: Command = {
  name: "plan",
  group: "workflow",
  family: "sprint",
  order: 15,
  mode: "show",
  aspects: {},
  examples: ['plan "landing queue that survives a crash"', 'plan "faster stats" --verbose'],
  see: ["register", "next", "atlas", "sprint"],
  summary: "size a piece of work, find its register rows, propose the missing ones (a dry run), and say what to run next",
  usage: ['plan "TEXT" [--days N] [--verbose] [--json]', "                                      sizes the work (initiative, epic, story, defect), ranks its register rows,", "                                      proposes missing rows as `hs register add` lines (never applied), lists recent", "                                      commits and proofs of its capabilities and the designs that mention it; an", "                                      optional [plan] advisor in .haystack reads it all and its answer is shown"],
  reads: ["items", "atlas"],
  facts: ["trunk_commit", "file_change", "doc"],
  acts: ["run what .haystack declares"],
  run: planRun,
};
