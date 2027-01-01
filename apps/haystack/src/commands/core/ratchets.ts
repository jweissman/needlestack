import { memoUntilRun } from "../../gitmemo.ts";
import { collecting } from "../../observation.ts";
import { tightenRatchets } from "../../ratchet-tighten.ts";
import { RECEIPT_SCHEMA, runCapability } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";

async function ratchetsRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = collecting(await call.context());
  if (o.flags.has("update")) {
    ctx.still = !o.flags.has("run") && !process.env.CI && "where kept"; // a suite is not run for a number that no pass on these files has given (NS-1173)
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
  booleans: ["update", "baselines", "run", "adopt", "trend"],
  summary: "numbers that may only get better; --update tightens improved baselines",
  usage: [
    "ratchets [--json]                     each number against its baseline; one read from a task's output (a test suite) says when it was last read, if the task has not passed on these files",
    "ratchets --run                        runs those tasks too, as hs verify and the gates do; so does a CI run",
    "ratchets --update [--run]             tightens the baselines that improved and records new ids; a number read from a task that has not passed on these files is named, and read with --run",
    "ratchets --grep PATTERN [--json]      those that match, one a line",
    "ratchets NAME [--run] [--json]        one ratchet: its definition, baseline and last reading",
    "ratchets NAME --update | --adopt      tighten its baseline, or replace a lost one with today's value",
    "ratchets NAME --trend [--json]        its readings by revision (alone, --trend: every one in outline)",
    "ratchets add NAME --command C [--compare nonincreasing|nondecreasing] [--apply]",
    "ratchets remove NAME [--apply]        take it out of .haystack; its baseline file stays, and is named (refused while a gate requires it)",
    "ratchets --baselines [--json]         held numbers already checked in, and whether a ratchet gates each",
  ],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  undo: { add: "ratchets remove: takes it out of .haystack; its baseline file stays, and is named" },
  reads: ["verify", "readings"],
  acts: ["run what .haystack declares", "write files"],
  examples: ["ratchets", "ratchets tests_haystack --trend", "ratchets --update"],
  see: ["verify", "measure"],
  run: ratchetsRun,
};
