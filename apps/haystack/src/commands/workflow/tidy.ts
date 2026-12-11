// hs tidy (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import type { Call, Command } from "../registry.ts";

async function tidyRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const { tidy, renderTidy } = await import("../../tidy.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const t = tidy(facts.items);
  console.log(json ? JSON.stringify(t, null, 2) : renderTidy(t, facts.items));
  return 0;
}

export const command: Command = {
  name: "tidy",
  group: "workflow",
  order: 30,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "grooming: look-alike items, items with no owner or capability",
  usage: ["tidy [--json]                         grooming: look-alike items, items with no owner, items with no capability"],
  reads: ["items"],
  run: tidyRun,
};
