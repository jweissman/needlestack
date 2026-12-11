// hs profile (NS-295: one file per command, NS-382: the directory is the registry).

import type { Call, Command } from "../registry.ts";

async function profileRun(call: Call): Promise<number | undefined> {
  const ctx = await call.context();
  const p = ctx.config.repository?.profile;
  console.log(p ?? "default");
  if (!p && !call.json) console.log("(the repository's profile: the default until [repository] profile = \"NAME\" says otherwise)");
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
  examples: ["profile"],
  see: ["state", "capabilities"],
  run: profileRun,
};
