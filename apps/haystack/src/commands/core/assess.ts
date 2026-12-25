import { tell } from "../../envelope.ts";
import { memoUntilRun } from "../../gitmemo.ts";
import { collecting } from "../../observation.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function assessRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = collecting(await call.context());
  // NS-321: four questions about a change, in plain words; --run runs only the proofs that matter.
  const { gather, renderAssessment } = await import("../../assess.ts");
  const a = await gather(ctx, { base: one(o, "base"), run: o.flags.has("run") });
  tell({ next: a.next.map((command) => ({ command })) });
  console.log(json ? JSON.stringify(a, null, 2) : renderAssessment(a));
  return a.unread || a.affected.some((x) => x.state === "failed") ? 1 : 0;
}

export const command: Command = {
  name: "assess",
  group: "core",
  family: "proof",
  order: 18,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["run"],
  summary: "which promises a change reaches, which of them are to prove again, and the changed code that none covers",
  usage: ["assess [--base REF] [--run] [--json | --ids]  what this change may affect, what proves it, what ran here, what nothing covers", "                                      (--ids: the specs of what is not proved, for hs proofs run -)"],
  ids: { "": "must_run" },
  reads: ["atlas", "pins"],
  facts: ["receipt"],
  asks: ["changed", "reads", "spec"],
  examples: ["assess --base main", "assess --run --json"],
  see: ["check", "ci", "pins"],
  acts: ["run what .haystack declares"],
  run: (call) => memoUntilRun(() => assessRun(call)),
};
