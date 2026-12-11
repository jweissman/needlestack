// hs upkeep (NS-295: one file per command, NS-382: the directory is the registry).

import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function upkeepRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // NS-306: the maintenance Haystack itself costs, from history already there.
  const U = await import("../../upkeep.ts");
  const u = U.upkeep(ctx.root, ctx.config, one(o, "days") ? Number(one(o, "days")) : 90);
  const n = one(o, "number"); // one reading, for a [measure.*]
  const numbers: Record<string, number> = { "haystack-only": u.haystackOnly.share, "pin-churn": u.pinChurn.count, "false-failures": u.gate.falseFailures };
  if (n && !(n in numbers)) throw new Error(`--number is ${Object.keys(numbers).join(", ")}`);
  console.log(n ? numbers[n] : json ? JSON.stringify(u, null, 2) : U.renderUpkeep(u));
  return 0;
}

export const command: Command = {
  name: "upkeep",
  group: "core",
  order: 230,
  mode: "show",
  summary: "what Haystack costs to keep: haystack-only edits, pin churn, false failures",
  usage: ["upkeep [--days N] [--json] [--number haystack-only|pin-churn|false-failures]", "                                      what Haystack costs to keep: haystack-only edits (%), pin churn, false gate failures"],
  beyond: ["git history"],
  examples: ["upkeep", "upkeep --days 30 --json"],
  see: ["stats", "trend"],
  run: upkeepRun,
};
