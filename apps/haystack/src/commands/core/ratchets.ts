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
  // At hand it answers from what is kept, and starts no suite to read a number from (NS-836). A CI run is asked for evidence, so there it does.
  ctx.still = !o.flags.has("run") && !process.env.CI;
  return memoUntilRun(() => runCapability(ctx, "ratchets", o));
}

export const command: Command = {
  name: "ratchets",
  group: "core",
  family: "proof",
  order: 80,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["update", "baselines", "run"],
  summary: "numbers that may only get better; --update tightens improved baselines",
  usage: [
    "ratchets [--json]                     each number against its baseline; one read from a task's output (a test suite) says when it was last read, if the task has not passed on these files",
    "ratchets --run                        runs those tasks too, as hs verify and the gates do; so does a CI run",
    "ratchets --update                     measures all, and tightens the baselines that improved",
    "ratchets --baselines [--json]        held numbers already checked in, and whether a ratchet gates each",
  ],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  reads: ["verify", "readings"],
  acts: ["run what .haystack declares", "write files"],
  examples: ["ratchets", "ratchets --run", "ratchets --update"],
  see: ["ratchet", "verify", "measure"],
  run: ratchetsRun,
};
