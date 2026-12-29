import { RECEIPT_SCHEMA, runCapability } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";
import { memoScope } from "../../gitmemo.ts";

/** The intrinsic gate is a capability like any other; it is a command so that it has a page. */
async function verifyRun(call: Call): Promise<number | undefined> {
  // One run, one look at git (NS-530): the revision and the worktree digest share one `git status`, which on a large
  // tree costs more than the rest of the gate (Kyrie: two of them were ~265 ms of ~540).
  const { asJob, later } = await import("../../later.ts");
  const ended = asJob();
  const { flags } = call.o;
  // Someone who watches is not kept waiting for a test suite (NS-932). A script, a gate and CI are: they act on the answer.
  const away = !flags.has("foreground") && !flags.has("json") && !flags.has("pure") && !flags.has("fresh") && !process.env.CI && (flags.has("background") || !!process.stdout.isTTY);
  return memoScope(async () => {
    const ctx = await call.context();
    if (away) Object.assign(ctx, { wanted: new Set<string>() });
    const code = await runCapability(ctx, "verify", call.o, call.o.words.slice(1));
    ended?.(code);
    // Of the process, not of the verdict: on stderr, as progress is.
    // A landing refuses it whatever the gate says, and after the whole suite (NS-1008).
    for (const said of await (await import("../../land-batch.ts")).unsaidHere(ctx.root, ctx.config)) console.error(`\nhs land would refuse this lane: ${said}`);
    for (const task of ctx.wanted ?? []) console.error(`\n${(await later(ctx, task)).join("\n")}`);
    return code;
  });
}

export const command: Command = {
  name: "verify",
  group: "core",
  family: "proof",
  order: 10,
  mode: "check",
  summary: "the cheap first gate: register, pins, ratchets, boundaries (CI runs it first, with --pure)",
  booleans: ["foreground", "background"],
  usage: [
    "verify [--pure] [--json]               in a terminal, a test suite that a ratchet reads runs in the background: the rest is answered now, and it says when to ask again (until then: exit 1)",
    "verify --foreground                          stays until everything is measured, as it does in a script, a gate and CI",
    "verify --background                    does not wait, terminal or not",
  ],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  reads: ["verify"],
  examples: ["verify", "verify --pure --json"],
  see: ["gate", "pins", "ratchets", "lint"],
  acts: ["run what .haystack declares"],
  run: verifyRun,
};
