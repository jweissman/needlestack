// hs verify (NS-295: one file per command, NS-382: the directory is the registry).

import { RECEIPT_SCHEMA, runCapability, register, check } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";
import { memoScope } from "../../gitmemo.ts";

/** The intrinsic gate is a capability like any other; it is a command so that it has a page. */
async function verifyRun(call: Call): Promise<number | undefined> {
  // One run, one look at git (NS-530): the revision and the worktree digest share one `git status`, which on a large
  // tree costs more than the rest of the gate (Kyrie: two of them were ~265 ms of ~540).
  return memoScope(async () => runCapability(await call.context(), "verify", call.o, call.o.words.slice(1)));
}

export const command: Command = {
  name: "verify",
  group: "core",
  order: 10,
  mode: "check",
  summary: "the cheap first gate: register, pins, ratchets, boundaries (CI runs it first, with --pure)",
  usage: ["verify [--pure] [--json]"],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  reads: ["verify"],
  examples: ["verify", "verify --pure --json"],
  see: ["gate", "pins", "ratchets", "lint"],
  run: verifyRun,
};
