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
  usage: [
    "pins [--run] [--json]",
    "pins --grep PATTERN [--json]          those that match, one a line",
    "pins NAME [--run] [--json]            one pin: its claim and its last reading",
    "pins add NAME --command C [--description D] [--inputs \"glob,glob\"] [--apply]",
    "pins remove NAME [--apply]            take it out of .haystack (dry run unless --apply); refused while a gate requires it",
  ],
  undo: { add: "pins remove: takes it out of .haystack; refused while a gate requires it" },
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  reads: ["pins"],
  facts: ["spec"],
  acts: ["write files", "run what .haystack declares"],
  examples: ["pins", "pins NAME", "pins --run"],
  see: ["check", "validate", "atlas"],
  run: pinsRun,
};
