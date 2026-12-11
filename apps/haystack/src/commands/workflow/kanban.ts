// hs kanban (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function kanbanRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The register as a board (kanban.ts): columns by state, or --by owner|initiative|stream|kind; --sprint for the sprint's.
  const { board, renderBoard } = await import("../../kanban.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const by = (one(o, "by") ?? "state") as import("../../kanban.ts").By;
  if (!["state", "owner", "initiative", "stream", "kind"].includes(by)) throw new Error("--by is state, owner, initiative, stream or kind");
  const S = await import("../../sprint.ts");
  const streams = S.streamsOf(ctx.config);
  const sp = o.flags.has("sprint") ? S.currentSprint(ctx.root, ctx.config) : undefined;
  if (o.flags.has("sprint") && !sp) throw new Error("no sprint running (hs sprint plan --apply)");
  const cols = board(facts.items, { by, streamOf: streams.length ? S.streamOf(streams, ctx.config.health) : undefined, sprint: sp ? new Set(sp.streams.flatMap((x) => x.ids)) : undefined });
  if (json) console.log(JSON.stringify(cols.map((c) => ({ title: c.title, cards: c.cards.map((i) => ({ id: i.id, what: i.what, state: i.state, pri: i.pri })) })), null, 2));
  else console.log(`${sp ? `SPRINT ${sp.id}\n\n` : ""}${renderBoard(cols, { width: Math.min(process.stdout.columns || 110, 140), by, color: !!process.stdout.isTTY && !process.env.NO_COLOR, limit: Number(one(o, "limit") ?? 12) })}`);
  return 0;
}

export const command: Command = {
  name: "kanban",
  aliases: ["board"],
  group: "workflow",
  order: 90,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["sprint"],
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the register as a board, by state, owner, initiative, stream or kind",
  flags: ["limit"],
  usage: ["kanban [--by state|owner|initiative|stream|kind] [--sprint] [--json]", "                                      the register as a board, cards with state and priority icons"],
  reads: ["items", "sprint"],
  run: kanbanRun,
};
