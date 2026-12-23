import { readRegister } from "../../register.ts";
import { partialWords } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function tidyRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const { tidy, renderTidy } = await import("../../tidy.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const t = tidy(facts.items);
  console.log(json ? JSON.stringify({ ...t, ...(facts.partial.length ? { partial: facts.partial } : {}) }, null, 2) : `${renderTidy(t, facts.items)}${facts.partial.length ? `\n  not all is here${partialWords(facts.partial)}` : ""}`);
  return 0;
}

export const command: Command = {
  name: "tidy",
  group: "workflow",
  family: "register",
  order: 30,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "grooming: look-alike items, items with no owner or capability, items partly done",
  usage: ["tidy [--json]                         grooming: look-alike items, items with no owner, items with no capability, items partly done"],
  reads: ["items"],
  run: tidyRun,
};
