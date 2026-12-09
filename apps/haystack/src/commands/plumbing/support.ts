// hs support (NS-295: one file per command, NS-382: the directory is the registry).

import { explain } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function supportRun(call: Call): Promise<number | undefined> {
  const { action, name } = call;
  const ctx = await call.context();
  if (action === "list") {
    for (const [n, t] of Object.entries(ctx.config.support ?? {})) console.log(`${n}\t${t.description ?? ""}`.trimEnd());
    return 0;
  }
  if (action === "explain" && name) return explain(ctx, name, true);
  return undefined;
}

export const command: Command = {
  name: "support",
  group: "plumbing",
  order: 70,
  mode: "show",
  summary: "the repository's own tasks: support list, support explain NAME",
  usage: ["support list", "support explain NAME"],
  reads: ["config"],
  run: supportRun,
};
