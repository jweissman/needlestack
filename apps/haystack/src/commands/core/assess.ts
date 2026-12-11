// hs assess (NS-295: one file per command, NS-382: the directory is the registry).

import { one, check } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function assessRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // NS-321: four questions about a change, in plain words; --run runs only the proofs that matter.
  const { gather, renderAssessment } = await import("../../assess.ts");
  const a = await gather(ctx, { base: one(o, "base"), run: o.flags.has("run") });
  console.log(json ? JSON.stringify(a, null, 2) : renderAssessment(a));
  return a.affected.some((x) => x.state === "failed") ? 1 : 0;
}

export const command: Command = {
  name: "assess",
  group: "core",
  order: 180,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["run"],
  summary: "what this change may affect, what proves it, what ran, what nothing covers",
  usage: ["assess [--base REF] [--run] [--json]  what this change may affect, what proves it, what ran here, what nothing covers"],
  reads: ["atlas", "pins"],
  beyond: ["git diff", "receipts"],
  examples: ["assess --base main", "assess --run --json"],
  see: ["ci", "validate", "pins"],
  run: assessRun,
};
