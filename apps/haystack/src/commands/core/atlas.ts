import { readRegister } from "../../register.ts";
import { one, READS_SCHEMA } from "../kit.ts";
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
  console.log(json ? JSON.stringify({ schema: READS_SCHEMA, ...view }, null, 2) : renderAtlas(view, { items: o.flags.has("items"), open: o.flags.has("open"), depth: one(o, "depth") ? Number(one(o, "depth")) : undefined }));
  return 0;
}

export const command: Command = {
  name: "atlas",
  group: "core",
  family: "proof",
  order: 50,
  ids: { "": "nodes.**.capabilities.id" },
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["items", "open"],
  summary: "the feature map with the register rolled up onto it",
  usage: ["atlas [--items] [--open] [--depth N] [--json]", "                                      the feature map with the register rolled up onto it"],
  plumbing: { schema: READS_SCHEMA, json: "object", exits: { 0: "the map was written", 2: "not a use of the command, or hs failed (a message on stderr)" } },
  reads: ["atlas", "items"],
  examples: ["atlas", "atlas --items --depth 2"],
  see: ["pins", "register", "lint"],
  run: atlasRun,
};
