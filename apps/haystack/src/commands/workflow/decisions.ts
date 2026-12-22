// hs decisions (NS-327): the log of rulings, newest first. hs decide records one.

import { grepOf, matches } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const DECISIONS_SCHEMA = 1;

async function decisionsRun(call: Call): Promise<number | undefined> {
  const { o, json, action, root } = call;
  const D = await import("../../decisions.ts");
  const all = await D.readDecisions(root);
  if (action) {
    const hit = D.findDecision(all, action);
    if (!hit) throw new Error(`no decision record ${action}: hs decisions lists them`);
    if (Array.isArray(hit)) throw new Error(`${action} names ${hit.length} records; name one: ${hit.map((d) => d.name).join(", ")}`);
    const text = await Bun.file(`${root}/${hit.path}`).text();
    console.log(json ? JSON.stringify({ schema: DECISIONS_SCHEMA, ...hit, text }, null, 2) : text.trimEnd());
    return 0;
  }
  const grep = grepOf(o);
  const list = all.filter((d) => matches(grep, d.name, d.title, d.supersedes ?? ""));
  if (json) console.log(JSON.stringify({ schema: DECISIONS_SCHEMA, decisions: list }, null, 2));
  else if (!list.length) console.log(all.length ? "no decision record matches" : "no decision records yet: they live in docs/decisions/");
  else for (const d of list) console.log(`${d.date}  ${d.title}${d.supersedes ? `  (supersedes ${d.supersedes})` : ""}\n            ${d.name}`);
  return 0;
}

export const command: Command = {
  name: "decisions",
  group: "workflow",
  family: "sprint",
  order: 22,
  ids: { "": "decisions.name" },
  mode: "show",
  summary: "the log of rulings: docs/decisions/, newest first, with what each supersedes",
  usage: ["decisions [--grep PATTERN] [--json]   each record: date, title, what it supersedes", "decisions NAME|DATE                  one record in full (a unique part of its name will do)"],
  examples: ["decisions", "decisions --grep landing", "decisions 2026-12-09-haystack-alone"],
  see: ["decide"],
  beyond: ["decision records"],
  run: decisionsRun,
};
