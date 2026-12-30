import { show } from "../../frame.ts";
import type { Call, Command } from "../registry.ts";

async function profileRun(call: Call): Promise<number | undefined> {
  const ctx = await call.context();
  const p = ctx.config.repository?.profile;
  if (call.json) return console.log(JSON.stringify({ schema: 1, profile: p ?? null })), 0;
  return show({ name: "PROFILE", about: p ?? "default: none is set ([repository] profile = \"NAME\" in .haystack names one)", aspects: [] }, command);
}

export const command: Command = {
  name: "profile",
  group: "plumbing",
  family: "programs",
  order: 80,
  mode: "show",
  hidden: true,
  gone: "capabilities profile",
  summary: "the repository's profile",
  usage: ["profile [--json]"],
  plumbing: { schema: 1, json: "object", exits: { 0: "the profile is shown, or null where none is set", 2: "not a use of the command" } },
  aspects: {},
  reads: ["config"],
  examples: ["profile"],
  see: ["state", "capabilities"],
  run: profileRun,
};
