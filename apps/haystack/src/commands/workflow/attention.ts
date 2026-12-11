// hs attention (NS-295: one file per command, NS-382: the directory is the registry).

import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function attentionRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  // NS-322: one feed, by rules; the steward, needle and the pals read the same answer.
  const { gatherAttention, renderAttention } = await import("../../attention.ts");
  const a = await gatherAttention(ctx);
  const mission = await (await import("../../news.ts")).missionHead(ctx);
  console.log(json ? JSON.stringify(mission ? { mission, ...a } : a, null, 2) : `${mission ? `${mission.line}\n\n` : ""}${renderAttention(a)}`);
  return 0;
}

export const command: Command = {
  name: "attention",
  group: "workflow",
  order: 110,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "what needs you now, what is being watched, and that the rest is quiet",
  usage: ["attention [--json]                    what needs you now, what is being watched, and that the rest is quiet"],
  reads: ["items", "verify"],
  beyond: ["receipts", "lanes"],
  run: attentionRun,
};
