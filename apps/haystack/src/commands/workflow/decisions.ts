// hs decisions (NS-327): the log of rulings, newest first. hs decide records one.

import type { Report } from "../../report.ts";
import { grepOf, matches } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const DECISIONS_SCHEMA = 1;

async function decisionsRun(call: Call): Promise<Report> {
  const { o, json, action, root } = call;
  const D = await import("../../decisions.ts");
  const all = await D.readDecisions(root);
  if (action === "supersedes") {
    if (json) throw new Error("--json takes no word here: hs decisions --json has what each supersedes");
    return { page: (await import("../../lists.ts")).supersedingFrame(root, all, o.flags.has("all")), of: command };
  }
  if (action) {
    const hit = D.findDecision(all, action);
    if (!hit) throw new Error(`no decision record ${action}: hs decisions lists them`);
    if (Array.isArray(hit)) throw new Error(`${action} names ${hit.length} records; name one: ${hit.map((d) => d.name).join(", ")}`);
    const text = await Bun.file(`${root}/${hit.path}`).text();
    return { data: { schema: DECISIONS_SCHEMA, ...hit, text }, page: text.trimEnd() };
  }
  const grep = grepOf(o);
  const list = all.filter((d) => matches(grep, d.name, d.title, d.supersedes ?? ""));
  const data = { schema: DECISIONS_SCHEMA, decisions: list };
  if (o.flags.has("all") && list.length) return { data, page: list.map((d) => `${d.date}  ${d.title}${d.supersedes ? `  (supersedes ${d.supersedes})` : ""}\n            ${d.name}`).join("\n") };
  // With no record at all that is what is said, whatever was searched for.
  return { data, page: (await import("../../lists.ts")).decisionsFrame(root, list, all.length ? o.values.get("grep")?.at(-1) : undefined), of: command };
}

export const command: Command = {
  name: "decisions",
  group: "workflow",
  family: "sprint",
  order: 22,
  ids: { "": "decisions.name" },
  mode: "show",
  booleans: ["all"],
  aspects: { supersedes: "here" },
  summary: "the log of rulings: docs/decisions/, newest first, with what each supersedes",
  usage: [
    "decisions [--grep PATTERN] [--json]   the newest records, by date and title",
    "decisions [--all]                     every record: date, title, what it supersedes, file name",
    "decisions supersedes [--all]          those that replace an earlier ruling",
    "decisions NAME|DATE                   one record in full (a unique part of its name will do)",
  ],
  examples: ["decisions", "decisions --grep landing", "decisions 2026-12-09-haystack-alone"],
  see: ["decide"],
  facts: ["decision"],
  run: decisionsRun,
};
