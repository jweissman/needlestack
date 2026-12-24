import { basename } from "node:path";
import { show } from "../../frame.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function upkeepRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // NS-306: the maintenance Haystack itself costs, from history already there.
  const U = await import("../../upkeep.ts");
  const u = await U.upkeep(ctx, one(o, "days") ? Number(one(o, "days")) : 90);
  const n = one(o, "number"); // one reading, for a [measure.*]
  const numbers: Record<string, number> = { "haystack-only": u.haystackOnly.share, "pin-churn": u.pinChurn.count, "false-failures": u.gate.falseFailures };
  if (n && !(n in numbers)) throw new Error(`--number is ${Object.keys(numbers).join(", ")}`);
  if (n || json) console.log(n ? numbers[n] : JSON.stringify(u, null, 2));
  else return show(U.upkeepFrame(u, basename(ctx.root), o.flags.has("all")), command, call.action);
  return 0;
}

export const command: Command = {
  name: "upkeep",
  group: "core",
  family: "repo",
  order: 230,
  mode: "show",
  summary: "what Haystack costs to keep: haystack-only edits, pin churn, false failures",
  usage: ["upkeep [--all]                        --all: every commit behind a count", "upkeep [--days N] [--json] [--number haystack-only|pin-churn|false-failures]", "                                      what Haystack costs to keep: haystack-only edits (%), pin churn, false gate failures"],
  asks: ["trunk_commit", "file_change"],
  examples: ["upkeep", "upkeep --days 30 --json"],
  aspects: { "haystack-only": "upkeep --number haystack-only", keeping: "here", "pin-churn": "upkeep --number pin-churn", "false-failures": "upkeep --number false-failures" },
  see: ["stats", "measure"],
  run: upkeepRun,
};
