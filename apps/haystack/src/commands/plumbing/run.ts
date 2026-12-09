// hs run (NS-295: one file per command, NS-382: the directory is the registry).

import { runCapability } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function runRun(call: Call): Promise<number | undefined> {
  const { o, action } = call;
  const ctx = await call.context();
  if (action) return runCapability(ctx, action, o);
  return undefined;
}

export const command: Command = {
  name: "run",
  group: "plumbing",
  order: 60,
  mode: "run",
  summary: "run a capability by name (also: hs NAME)",
  usage: ["run NAME [--input k=v]... [--json]    run a capability (also: hs NAME)"],
  run: runRun,
};
