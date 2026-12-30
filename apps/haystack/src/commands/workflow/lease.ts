// hs lease (NS-438): item-ID leases for lanes, so parallel branches never allocate the same register id.

import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function leaseRun(call: Call): Promise<number | undefined> {
  const { o, json, action, name } = call;
  const ctx = await call.context();
  const leases = await import("../../leases.ts");
  const range = (l: { prefix: string; from: number; to: number }) => `${l.prefix}-${l.from}..${l.prefix}-${l.to}`;
  const lane = one(o, "lane");
  if (action === "ids" && lane) {
    const count = one(o, "count") === undefined ? undefined : Number(one(o, "count"));
    const apply = o.flags.has("apply");
    const lease = await leases.leaseIds(ctx.root, ctx.config.register, { lane, count, prefix: one(o, "prefix"), apply });
    if (json) console.log(JSON.stringify({ ...lease, applied: apply }, null, 2));
    else console.log(apply ? `leased ${range(lease)} to ${lane}` : `dry run: would lease ${range(lease)} to ${lane}\nre-run with --apply`);
    return 0;
  }
  if (!action || action === "list" || (action === "ids" && (!name || name === "list"))) {
    const { live, all } = leases.readLeases(ctx.root);
    const rows = [];
    for (const l of all) {
      const seen = await leases.idsSeen(ctx.root, ctx.config.register, l.prefix);
      const used = [...seen].filter((n) => n >= l.from && n <= l.to).length;
      rows.push({ ...l, used, size: l.to - l.from + 1, live: live.includes(l) });
    }
    if (json) console.log(JSON.stringify(rows, null, 2));
    else if (!rows.length) console.log("no leases — hs lane ids --lane L --apply");
    else for (const r of rows) console.log(`${r.lane.padEnd(16)} ${range(r).padEnd(24)} ${`${r.used}/${r.size} used`.padEnd(12)} ${r.live ? "live" : "released"}`);
    return 0;
  }
  return undefined;
}

export const command: Command = {
  name: "lease",
  group: "workflow",
  family: "landing",
  order: 125,
  mode: "plan",
  hidden: true,
  gone: "lane ids",
  summary: "item-id ranges for lanes: parallel lanes never allocate the same id",
  usage: [
    "lease ids --lane L [--count N] [--prefix P] [--apply]",
    "                                      reserve N ids (default 50) above every id on any branch and every lease; dry run without --apply",
    "lease ids [list] [--json]             the same as list",
    "lease list [--json]                   the leases, and how many ids of each are used",
  ],
  facts: ["lease"],
  examples: ["lease list", "lease ids --lane help --count 20"],
  see: ["lane", "register"],
  run: leaseRun,
};
