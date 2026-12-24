import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function punchlistRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const word = call.action;
  if (word !== undefined && json) throw new Error("--json takes no word here: hs punchlist --json is the whole list");
  const ctx = await call.context();
  const { punchlist, heldDefects, renderPunchlist } = await import("../../punchlist.ts");
  const { transitions } = await import("../../history.ts");
  const { pastOf } = await import("../../item-history.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const history = transitions(await pastOf(ctx.root, ctx.config)).items;
  const kinds = one(o, "kind") ? [one(o, "kind")!] : ctx.config.punchlist?.kinds;
  const list = punchlist(facts.items, {
    kinds,
    atlas: (await (await import("../../facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas,
    firstSeen: new Map([...history].map(([id, h]) => [id, h.firstSeen])),
  });
  if (json) return console.log(JSON.stringify(list, null, 2)), 0;
  const held = heldDefects(facts.items, kinds);
  const whole = o.flags.has("all");
  if (word === undefined && (whole || o.flags.has("why"))) return console.log(renderPunchlist(list, { why: o.flags.has("why"), held })), 0;
  const L = await import("../../lists.ts");
  const { show } = await import("../../frame.ts");
  return show(word === undefined ? L.punchlistFrame(ctx.root, list, held) : L.punchlistWord(ctx.root, word, list, held, whole), command);
}

export const command: Command = {
  name: "punchlist",
  group: "workflow",
  family: "register",
  order: 60,
  ids: { "": "item.id" },
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["why", "all"],
  aspects: { held: "here", areas: "here" },
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "open defects and friction in work order",
  usage: [
    "punchlist [--kind K] [--json]         open defects and friction in work order: P0s first, then severity × impact; the first few",
    "punchlist [held|areas] [--all]        those held and so not ranked, or the parts of the map they are in (--all: all of it)",
    "punchlist [--all] [--why]             every one as a table; --why says where each severity and impact came from: severity is the item's",
    "                                      own, or from its priority; impact is its own, or 1 and more for what it blocks, its neighbours and its age",
  ],
  reads: ["items", "atlas"],
  facts: ["item_event"],
  run: punchlistRun,
};
