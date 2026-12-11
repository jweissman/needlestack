// hs publish (NS-295: one file per command, NS-382: the directory is the registry).

import { one, runCapability } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function publishRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = await call.context();
  if (one(o, "topics")) o.values.set("input", [`topics=${one(o, "topics")}`]);
  const mission = await (await import("../../news.ts")).missionHead(ctx);
  return runCapability(ctx, "publish", o, [], mission);
}

export const command: Command = {
  name: "publish",
  group: "workflow",
  order: 150,
  mode: "publish",
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "put Haystack's reports on the postbox shelf",
  usage: ["publish [--topics stats,punchlist,verify,atlas]", "                                      put Haystack's reports on the postbox shelf (~/.postbox)"],
  reads: ["summary", "atlas", "verify"],
  run: publishRun,
};
