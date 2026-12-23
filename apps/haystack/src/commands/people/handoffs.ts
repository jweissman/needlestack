import { basename } from "node:path";
import { show } from "../../frame.ts";
import { readRegister } from "../../register.ts";
import type { Call, Command } from "../registry.ts";

async function handoffsRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { readNotes } = await import("../../notes.ts");
  const { frictionReport, frictionFrame } = await import("../../friction.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const report = frictionReport(await readNotes(ctx.root, ctx.config.register ?? {}), Object.fromEntries(facts.items.map((i) => [i.id, i.kind])));
  if (o.flags.has("count")) console.log(report.handoffs.length);
  else if (json) console.log(JSON.stringify(report, null, 2));
  else return show(frictionFrame(report, basename(ctx.root), call.action !== undefined), command, call.action);
  return 0;
}

export const command: Command = {
  name: "handoffs",
  group: "people",
  family: "status",
  order: 70,
  mode: "show",
  summary: "times a person stepped in on an agent's work, per agent and task kind",
  aspects: { agents: "here", work: "here", how: "here", other: "here" },
  usage: ["handoffs [--json|--count]             times a person stepped in on an agent's work, per agent and task kind", "                                      (from notes \"Handoff (AGENT, ITEM): …\"), apart from agent friction"],
  reads: ["items", "notes"],
  examples: ["handoffs", "handoffs --count"],
  see: ["notes", "stats"],
  run: handoffsRun,
};
