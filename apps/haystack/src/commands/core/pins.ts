import { memoUntilRun } from "../../gitmemo.ts";
import { collecting } from "../../observation.ts";
import { RECEIPT_SCHEMA, runCapability } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";

async function pinsRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = collecting(await call.context());
  if (o.flags.has("run")) {
    o.values.set("input", [...(o.values.get("input") ?? []), "run=true"]);
    return runCapability(ctx, "pins", o);
  }
  return memoUntilRun(() => runCapability(ctx, "pins", o));
}

export const command: Command = {
  name: "pins",
  group: "core",
  family: "proof",
  order: 60,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["run"],
  summary: "the atlas pins: whether each claim's proof holds (--run runs them)",
  usage: ["pins [--run] [--json]"],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  reads: ["pins"],
  facts: ["spec"],
  acts: ["run what .haystack declares"],
  examples: ["pins", "pins --run"],
  see: ["pin", "validate", "verify"],
  run: pinsRun,
};
