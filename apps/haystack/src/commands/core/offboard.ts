// hs offboard (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../registry.ts";

async function offboardRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // NS-306: leaving is a command too. Only the working tree changes; committing is the person's.
  const U = await import("../../upkeep.ts");
  const plan = U.offboardPlan(ctx.root, ctx.config);
  const apply = o.flags.has("apply");
  if (apply) U.offboard(ctx.root, plan);
  console.log(json ? JSON.stringify(plan, null, 2) : U.renderOffboard(plan, apply));
  return 0;
}

export const command: Command = {
  name: "offboard",
  group: "core",
  order: 240,
  mode: "plan",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "what to remove so plain Markdown and tests remain (--apply removes it)",
  usage: ["offboard [--apply] [--json]           what to remove so plain Markdown and tests remain; --apply removes it (no commit)"],
  beyond: ["files"],
  run: offboardRun,
};
