import { tell } from "../../envelope.ts";
import { observed } from "../../observation.ts";
import { READS_SCHEMA } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function lintRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  // A read: lint over a provider's register judges the last accepted result and never starts the provider (NS-605).
  const ctx = observed(await call.context());
  const { renderLint } = await import("../../lint.ts");
  const { lintFacts } = await import("../../run-facts.ts");
  const r = await lintFacts(ctx);
  const code = r.errors.length || (o.flags.has("strict") && r.warnings.length) ? 1 : 0;
  tell({ verdict: code ? "fails" : "holds" });
  console.log(json ? JSON.stringify({ schema: READS_SCHEMA, ...r }, null, 2) : renderLint(r));
  return code;
}

export const command: Command = {
  name: "lint",
  group: "core",
  family: "register",
  order: 40,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["strict"],
  summary: "can every downstream tool read the register and atlas?",
  usage: ["lint [--strict] [--json]              can every downstream tool read the register and atlas?"],
  plumbing: { schema: READS_SCHEMA, json: "object", exits: { 0: "no error (under --strict, no warning either)", 1: "an error, or under --strict a warning", 2: "not a use of the command, or hs failed (a message on stderr)" } },
  facts: ["finding"],
  reads: ["items", "atlas"],
  examples: ["lint", "lint --strict --json"],
  see: ["register", "atlas", "verify"],
  run: lintRun,
};
