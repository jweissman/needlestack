// hs atlas (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import { one, register } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function atlasRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { atlasView, renderAtlas } = await import("../../atlas.ts");
  const { readAtlas } = await import("../../facts.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  // Read-only: the accepted provider results, their capabilities and pins, and a word when they are stale (NS-317).
  const read = await readAtlas(ctx.root, ctx.config, facts.items);
  const view = { ...atlasView(read.atlas, facts.items, ctx.config.atlas?.aliases), ...(read.stale ? { stale: read.stale } : {}) };
  console.log(json ? JSON.stringify(view, null, 2) : renderAtlas(view, { items: o.flags.has("items"), open: o.flags.has("open"), depth: one(o, "depth") ? Number(one(o, "depth")) : undefined }));
  return 0;
}

export const command: Command = {
  name: "atlas",
  group: "core",
  order: 50,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["items", "open"],
  summary: "the feature map with the register rolled up onto it",
  usage: ["atlas [--items] [--open] [--depth N] [--json]", "                                      the feature map with the register rolled up onto it"],
  reads: ["atlas", "items"],
  examples: ["atlas", "atlas --items --depth 2"],
  see: ["pins", "register", "lint"],
  run: atlasRun,
};
