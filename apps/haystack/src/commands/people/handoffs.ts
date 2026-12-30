import { basename } from "node:path";
import { readRegister } from "../../register.ts";
import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";

async function handoffsRun(call: Call): Promise<Report | number> {
  const { o } = call;
  const ctx = await call.context();
  const { readNotes } = await import("../../notes.ts");
  const { frictionReport, frictionFrame } = await import("../../friction.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const report = frictionReport(await readNotes(ctx.root, ctx.config.register ?? {}), Object.fromEntries(facts.items.map((i) => [i.id, i.kind])));
  // A count is printed as a number, with or without --json.
  if (o.flags.has("count")) return console.log(report.handoffs.length), 0;
  return { data: report, page: frictionFrame(report, basename(ctx.root), call.action !== undefined), of: command, word: call.action };
}

export const command: Command = {
  name: "handoffs",
  group: "people",
  family: "status",
  order: 70,
  mode: "show",
  hidden: true,
  gone: "notes handoffs",
  summary: "times a person stepped in on an agent's work, per agent and task kind",
  aspects: { agents: "here", work: "here", how: "here", other: "here" },
  usage: ["handoffs [--json|--count]             times a person stepped in on an agent's work, per agent and task kind", "                                      (from notes \"Handoff (AGENT, ITEM): …\"), apart from agent friction"],
  reads: ["items", "notes"],
  examples: ["handoffs", "handoffs --count"],
  see: ["notes", "stats"],
  run: handoffsRun,
};
