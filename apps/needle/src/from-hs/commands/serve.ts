// hs serve (NS-295: one file per command, NS-382: the directory is the registry).

import { serveStdio } from "../serve.ts";
import { projectId } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function serveRun(call: Call): Promise<number | undefined> {
  const { o, root } = call;
  const ctx = await call.context();
  if (!o.flags.has("stdio")) throw new Error("only --stdio is implemented");
  await serveStdio(ctx, await projectId(root));
  return 0;
}

export const command: Command = {
  name: "serve",
  group: "plumbing",
  order: 20,
  mode: "serve",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["stdio"],
  summary: "runner mode (NDJSON runner protocol)",
  usage: ["serve --stdio                         runner mode (NDJSON runner protocol)"],
  examples: ["serve --stdio"],
  see: ["kernel", "run"],
  run: serveRun,
};
