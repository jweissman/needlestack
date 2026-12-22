import { memoUntilRun } from "../../gitmemo.ts";
import { collecting } from "../../observation.ts";
import { tightenRatchets } from "../../execute.ts";
import { RECEIPT_SCHEMA, runCapability } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";

async function ratchetsRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = collecting(await call.context());
  if (o.flags.has("update")) {
    const changed = await tightenRatchets(ctx);
    console.log(changed.length ? changed.join("\n") : "no baseline improved");
    return 0;
  }
  return memoUntilRun(() => runCapability(ctx, "ratchets", o));
}

export const command: Command = {
  name: "ratchets",
  group: "core",
  family: "proof",
  order: 80,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["update", "baselines"],
  summary: "numbers that may only get better; --update tightens improved baselines",
  usage: ["ratchets [--update] [--json]", "ratchets --baselines [--json]        held numbers already checked in, and whether a ratchet gates each"],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  reads: ["verify", "readings"],
  beyond: ["baseline writes"],
  examples: ["ratchets", "ratchets --update"],
  see: ["ratchet", "verify", "measure"],
  run: ratchetsRun,
};
