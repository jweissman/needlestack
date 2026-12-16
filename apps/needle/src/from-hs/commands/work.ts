// hs work (NS-295: one file per command, NS-382: the directory is the registry).

import { one } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function workRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  const { work, renderWork } = await import("../work.ts");
  const num = (k: string) => (one(o, k) === undefined ? undefined : Number(one(o, k)));
  const w = await work(ctx, { item: action, profile: one(o, "profile"), attempts: num("attempts"), budget: num("budget") }, {
    emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
    cancelled: () => false,
  });
  console.log(json ? JSON.stringify(w, null, 2) : renderWork(w));
  return w.status === "escalated" ? 1 : 0;
}

export const command: Command = {
  name: "work",
  group: "agents",
  order: 30,
  mode: "dispatch",
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "next item, brief, lane, agent, land; send back on failure, then escalate",
  usage: ["work [ITEM] [--profile P] [--attempts N] [--budget USD]", "                                      next item, brief, lane, agent, land; send back on failure, then escalate"],
  reads: ["items"],
  run: workRun,
};
