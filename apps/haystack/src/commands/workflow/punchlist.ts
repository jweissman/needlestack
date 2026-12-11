// hs punchlist (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function punchlistRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { punchlist, heldDefects, renderPunchlist } = await import("../../punchlist.ts");
  const { registerVersions, transitions } = await import("../../history.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const history = transitions(await registerVersions(ctx.root, ctx.config.register)).items;
  const kinds = one(o, "kind") ? [one(o, "kind")!] : ctx.config.punchlist?.kinds;
  const list = punchlist(facts.items, {
    kinds,
    atlas: (await (await import("../../facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas,
    firstSeen: new Map([...history].map(([id, h]) => [id, h.firstSeen])),
  });
  console.log(json ? JSON.stringify(list, null, 2) : renderPunchlist(list, { why: o.flags.has("why"), held: heldDefects(facts.items, kinds) }));
  return 0;
}

export const command: Command = {
  name: "punchlist",
  group: "workflow",
  order: 60,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["why"],
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "open defects and friction in work order",
  usage: ["punchlist [--kind K] [--why] [--json] open defects and friction in work order: P0s, then severity × impact"],
  reads: ["items", "atlas"],
  beyond: ["history"],
  run: punchlistRun,
};
