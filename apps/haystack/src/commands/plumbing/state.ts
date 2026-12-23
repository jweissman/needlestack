import { show } from "../../frame.ts";
import type { Call, Command } from "../registry.ts";

const STATE_SCHEMA = 1;

async function stateRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  // NS-297: every local store, its class, schema and size; and anything no store declares.
  const st = await import("../../state.ts");
  const inv = st.inventory(ctx.root);
  if (json) return console.log(JSON.stringify({ schema: STATE_SCHEMA, ...inv }, null, 2)), 0;
  return show(st.stateFrame(inv, ctx.root, call.action), call.action === undefined ? command : undefined);
}

export const command: Command = {
  name: "state",
  group: "plumbing",
  family: "programs",
  order: 90,
  mode: "show",
  summary: "what hs keeps in <git-dir>/haystack, by class",
  usage: ["state [--json]                        what hs keeps in <git-dir>/haystack, by kind, and what may be deleted", "state authority|evidence|cache|history|personal|projection|other   the files of one kind, each with what it is"],
  aspects: { authority: "here", evidence: "here", cache: "here", history: "here", personal: "here", projection: "here", other: "here" },
  plumbing: { schema: STATE_SCHEMA, json: "object", exits: { 0: "the inventory was written", 2: "hs failed (a message on stderr)" } },
  beyond: ["state"],
  examples: ["state", "state --json"],
  see: ["stats", "support"],
  run: stateRun,
};
