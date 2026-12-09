// hs profile (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../registry.ts";

async function profileRun(call: Call): Promise<number | undefined> {
  const ctx = await call.context();
  console.log(ctx.config.repository?.profile ?? "default");
  return 0;
}

export const command: Command = {
  name: "profile",
  group: "plumbing",
  order: 80,
  mode: "show",
  summary: "the repository's profile",
  usage: ["profile"],
  reads: ["config"],
  run: profileRun,
};
