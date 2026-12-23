import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function kanbanRun(call: Call): Promise<number | undefined> {
  const { o, json, action: word } = call;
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
  const L = await import("../../lists.ts");
  // All of the closed ones when they are asked for by name: a board keeps only the last few.
  const found = word === undefined ? undefined : board(facts.items, { by, streamOf: streams.length ? S.streamOf(streams, ctx.config.health) : undefined, sprint: sp ? new Set(sp.streams.flatMap((x) => x.ids)) : undefined, closed: Number.MAX_SAFE_INTEGER }).find((c) => L.columnWord(c) === word);
  if (word !== undefined && !found) throw new Error(`hs kanban does not take "${word}"\n  it takes: ${cols.map(L.columnWord).join(" · ")}`);
  if (json) return console.log(JSON.stringify((found ? [found] : cols).map((c) => ({ title: c.title, cards: c.cards.map((i) => ({ id: i.id, what: i.what, state: i.state, pri: i.pri })) })), null, 2)), 0;
  const whole = o.flags.has("all");
  const limit = one(o, "limit");
  if (!found && (whole || limit !== undefined)) {
    console.log(`${sp ? `SPRINT ${sp.id}\n\n` : ""}${renderBoard(cols, { width: Math.min(process.stdout.columns || 110, 140), by, color: (await import("../../style.ts")).colourOn(), limit: limit === undefined ? Number.MAX_SAFE_INTEGER : Number(limit) })}`);
    return 0;
  }
  const { show } = await import("../../frame.ts");
  return show(found ? L.kanbanColumn(ctx.root, found, whole) : L.kanbanFrame(ctx.root, cols, by, sp?.id), { name: "kanban", aspects: { ...command.aspects, ...Object.fromEntries(cols.map((c) => [L.columnWord(c), "here"])) } });
}

export const command: Command = {
  name: "kanban",
  aliases: ["board"],
  group: "workflow",
  family: "register",
  order: 90,
  ids: { "": "cards.id", open: "cards.id", active: "cards.id", held: "cards.id", closed: "cards.id" },
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["sprint", "all"],
  aspects: { open: "here", active: "here", held: "here", closed: "here" },
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the register as a board, by state, owner, initiative, stream or kind",
  flags: ["limit"],
  usage: [
    "kanban [--by state|owner|initiative|stream|kind] [--sprint] [--json]   the register by column: how many, and the most urgent of each",
    "kanban [COLUMN] [--all]               one column's items (--all: every one)",
    "kanban --all [--limit N]              the board, columns side by side: ○ open ◐ active ⏸ held ● closed (the last few), ‼ P0 ! P1 · P2",
  ],
  reads: ["items", "sprint"],
  run: kanbanRun,
};
