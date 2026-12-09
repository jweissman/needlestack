// hs burnzone (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function burnzoneRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // What an agent may work with nobody watching, and what keeps the rest out (warden.ts).
  const W = await import("../../warden.ts");
  const z = await W.burnzone(ctx);
  const where = one(o, "where");
  if (where) {
    const { selector } = await import("../../../../../packages/lang/src/select.ts");
    const { itemFields } = await import("../../sprint.ts");
    const pick = selector(where);
    const { items } = await readRegister(ctx.root, ctx.config.register);
    const ok = new Set(items.filter((i) => pick(itemFields(i, ctx.config.health))).map((i) => i.id));
    z.in = z.in.filter((b) => ok.has(b.id));
    z.near = z.near.filter((n) => ok.has(n.id));
  }
  console.log(json ? JSON.stringify(z, null, 2) : W.renderBurnzone(z, o.flags.has("all")));
  return 0;
}

export const command: Command = {
  name: "burnzone",
  group: "workflow",
  order: 100,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["all"],
  summary: "the work an agent may take with nobody watching, and what keeps the rest out",
  usage: ["burnzone [--where S] [--all] [--json] the tranche an agent may work with nobody watching (agent-owned, ready,", "                                      not P0, not protected, checkable), and near items with what keeps each out"],
  reads: ["items", "sprint"],
  beyond: ["lanes"],
  run: burnzoneRun,
};
