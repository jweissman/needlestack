// hs intake (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../registry.ts";

async function intakeRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // What the pals proposed (READY / NOTE / LOOKALIKE in the outbox), taken within Haystack's bounds.
  const { intake, renderIntake } = await import("../../intake.ts");
  const r = await intake(ctx.root, ctx.config, { apply: o.flags.has("apply") });
  console.log(json ? JSON.stringify(r, null, 2) : renderIntake(r, o.flags.has("apply")));
  return 0;
}

export const command: Command = {
  name: "intake",
  group: "workflow",
  order: 40,
  mode: "plan",
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "what the pals proposed in the outbox, taken within bounds",
  usage: ["intake [--apply] [--json]             what the pals proposed in the outbox (READY, NOTE, LOOKALIKE), taken within bounds"],
  reads: ["items"],
  beyond: ["outbox"],
  run: intakeRun,
};
