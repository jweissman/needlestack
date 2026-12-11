// hs state (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../registry.ts";

const STATE_SCHEMA = 1;

async function stateRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  // NS-297: every local store, its class, schema and size; and anything no store declares.
  const st = await import("../../state.ts");
  const inv = st.inventory(ctx.root);
  console.log(json ? JSON.stringify({ schema: STATE_SCHEMA, ...inv }, null, 2) : st.renderInventory(inv));
  return 0;
}

export const command: Command = {
  name: "state",
  group: "plumbing",
  order: 90,
  mode: "show",
  summary: "what hs keeps in <git-dir>/haystack, by class",
  usage: ["state [--json]                        what hs keeps in <git-dir>/haystack, by class: authority, evidence, cache, history, personal"],
  plumbing: { schema: STATE_SCHEMA, json: "object", exits: { 0: "the inventory was written", 2: "hs failed (a message on stderr)" } },
  beyond: ["state"],
  examples: ["state", "state --json"],
  see: ["stats", "support"],
  run: stateRun,
};
