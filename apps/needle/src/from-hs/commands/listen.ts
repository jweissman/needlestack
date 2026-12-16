// hs listen (NS-295: one file per command, NS-382: the directory is the registry).

import { listen } from "../listen.ts";
import { one } from "../../../../haystack/src/commands/kit.ts";
import { projectId } from "../project.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function listenRun(call: Call): Promise<number | undefined> {
  const { o, root } = call;
  const ctx = await call.context();
  const { enterLobby } = await import("../../../../../packages/postbox/src/lobby.ts");
  const { Postbox } = await import("../../../../../packages/postbox/src/postbox.ts");
  const tokenFile = Bun.file(`${root}/.needle/token`);
  const token = process.env.NEEDLE_TOKEN ?? ((await tokenFile.exists()) ? (await tokenFile.text()).trim() : "");
  if (!token) throw new Error("no runner token: start `needle serve` first or set NEEDLE_TOKEN");
  // The token is the listener's credential alone: agents and gates started from here must not inherit it.
  delete process.env.NEEDLE_TOKEN;
  return listen(ctx, {
    needle: one(o, "needle") ?? process.env.NEEDLE_URL ?? "http://127.0.0.1:7427",
    token,
    project: await projectId(root),
    once: o.flags.has("once"),
    lobby: (p) => enterLobby(new Postbox(), p),
  });
}

export const command: Command = {
  name: "listen",
  group: "agents",
  order: 50,
  mode: "serve",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["once"],
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "a persistent actor that claims agent jobs from needle serve",
  usage: ["listen [--needle URL] [--once]       persistent actor: claims agent jobs from needle serve"],
  run: listenRun,
};
