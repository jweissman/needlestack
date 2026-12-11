// hs pins (NS-295: one file per command, NS-382: the directory is the registry).

import { RECEIPT_SCHEMA, runCapability, check } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";

async function pinsRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = await call.context();
  if (o.flags.has("run")) o.values.set("input", [...(o.values.get("input") ?? []), "run=true"]);
  return runCapability(ctx, "pins", o);
}

export const command: Command = {
  name: "pins",
  group: "core",
  order: 60,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["run"],
  summary: "the atlas pins: whether each claim's proof holds (--run runs them)",
  usage: ["pins [--run] [--json]"],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  reads: ["pins"],
  beyond: ["proof runs"],
  examples: ["pins", "pins --run"],
  see: ["pin", "validate", "verify"],
  run: pinsRun,
};
