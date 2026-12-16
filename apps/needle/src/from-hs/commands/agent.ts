// hs agent (NS-295: one file per command, NS-382: the directory is the registry).

import { one, need } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function agentRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  if (action !== "run") return undefined;
  const { agentRun } = await import("../actor.ts");
  const r = await agentRun(ctx, { lane: need(o, "lane"), profile: one(o, "profile"), goal: one(o, "goal") }, {
    emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
    cancelled: () => false,
  });
  const out = r.outputs as { lane?: { branch: string; head: string; commits: number }; gates?: { name: string; status: string }[]; reason?: string };
  console.log(json ? JSON.stringify(r, null, 2) : [
    `agent run ${r.status}${out.reason ? `: ${out.reason}` : ""}`,
    out.lane && `${out.lane.commits} commit(s) on ${out.lane.branch} at ${out.lane.head.slice(0, 9)}`,
    ...(out.gates ?? []).map((g) => `gate ${g.name} ${g.status}`),
  ].filter(Boolean).join("\n"));
  return r.status === "passed" ? 0 : 1;
}

export const command: Command = {
  name: "agent",
  group: "agents",
  order: 20,
  mode: "dispatch",
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "start an agent profile in a lane, fetch its commits back, gate, receipt",
  usage: ["agent run --lane ID [--profile P] [--goal TEXT]", "                                      start an agent profile in a lane, fetch its commits back, gate, receipt"],
  run: agentRun,
};
