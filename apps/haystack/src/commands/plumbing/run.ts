import { collecting } from "../../observation.ts";
import { RECEIPT_SCHEMA, runCapability } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";

async function runRun(call: Call): Promise<number | undefined> {
  const { o, action } = call;
  const ctx = collecting(await call.context());
  if (action) return runCapability(ctx, action, o);
  return undefined;
}

export const command: Command = {
  name: "run",
  group: "plumbing",
  family: "programs",
  order: 60,
  mode: "run",
  summary: "run a capability by name (also: hs NAME)",
  usage: ["run NAME [--input k=v]... [--json]    run a capability (also: hs NAME)"],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS, probe: ["run", "verify"] },
  examples: ["run verify", "run repo:test --json"],
  see: ["capabilities", "support", "explain"],
  facts: ["receipt"],
  acts: ["run what .haystack declares"],
  run: runRun,
};
