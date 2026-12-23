import { show } from "../../frame.ts";
import type { Call, Command } from "../registry.ts";

async function profileRun(call: Call): Promise<number | undefined> {
  const ctx = await call.context();
  const p = ctx.config.repository?.profile;
  // --json is the name alone, as it was; a script reads that.
  if (call.json) return console.log(p ?? "default"), 0;
  return show({ name: "PROFILE", about: p ?? "default: none is set ([repository] profile = \"NAME\" in .haystack names one)", aspects: [] }, command);
}

export const command: Command = {
  name: "profile",
  group: "plumbing",
  family: "programs",
  order: 80,
  mode: "show",
  summary: "the repository's profile",
  usage: ["profile"],
  aspects: {},
  reads: ["config"],
  examples: ["profile"],
  see: ["state", "capabilities"],
  run: profileRun,
};
