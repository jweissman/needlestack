// hs wake (NS-295: one file per command, NS-382: the directory is the registry).

import { join } from "node:path";
import { runCapability } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function wakeRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The haystack wakes itself: it takes what the pals asked for (when [pals] intake says it may), then puts its
  // sheets on the shelf, so the backlog they read next shows their nominations. (Due tasks join here: NS-166.)
  if (ctx.config.pals?.intake?.length) {
    const { intake, renderIntake } = await import("../../../../haystack/src/intake.ts");
    const r = await intake(ctx.root, ctx.config, { apply: true });
    if (r.read && !json) console.log(renderIntake(r, true));
  }
  return runCapability(ctx, "publish", o);
}

export const command: Command = {
  name: "wake",
  group: "workflow",
  order: 140,
  mode: "publish",
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "take what the pals asked for, then put the sheets on the shelf",
  usage: ["wake                                  wake up: put this repository's sheets on the shelf (more to come: due tasks)"],
  beyond: ["outbox"],
  run: wakeRun,
};
