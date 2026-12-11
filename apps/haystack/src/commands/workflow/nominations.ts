// hs nominations (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../registry.ts";

async function nominationsRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const { readNominations } = await import("../../intake.ts");
  const all = [...readNominations(ctx.root)];
  if (json) console.log(JSON.stringify(Object.fromEntries(all), null, 2));
  else if (!all.length) console.log("no nominations this week (pals nominate with READY: ID — why; hs intake --apply takes them)");
  else for (const [id, ns] of all) console.log(`${id.padEnd(8)} ${ns.map((n) => `${n.face ?? ""} ${n.by}`.trim()).join(", ")}${ns[0]!.why ? `: ${ns[0]!.why}` : ""}`);
  return 0;
}

export const command: Command = {
  name: "nominations",
  group: "workflow",
  order: 50,
  mode: "show",
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "items the pals think are ready this week",
  usage: ["nominations [--json]                  items the pals think are ready this week (they lift the plan; never change state)"],
  reads: ["nominations"],
  run: nominationsRun,
};
