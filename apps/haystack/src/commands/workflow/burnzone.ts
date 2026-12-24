import { asReported } from "../../effective.ts";
import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function burnzoneRun(call: Call): Promise<number | undefined> {
  const { o, json, action: word } = call;
  if (word !== undefined && json) throw new Error("--json takes no word here: hs burnzone --json has all of it");
  const ctx = await call.context();
  // What an agent may work with nobody watching, and what keeps the rest out (warden.ts).
  const W = await import("../../warden.ts");
  const z = await W.burnzone(ctx);
  const where = one(o, "where");
  if (where) {
    const pick = (await import("../../sprint.ts")).itemPicker(where, ctx.config);
    const { items } = await readRegister(ctx.root, ctx.config.register);
    const ok = new Set(asReported(items).filter(pick).map((i) => i.id));
    z.in = z.in.filter((b) => ok.has(b.id));
    z.near = z.near.filter((n) => ok.has(n.id));
  }
  if (json) return console.log(JSON.stringify(z, null, 2)), 0;
  const whole = o.flags.has("all");
  if (word === undefined && whole) return console.log(W.renderBurnzone(z, true)), 0;
  const L = await import("../../lists.ts");
  const { show } = await import("../../frame.ts");
  return show(word === undefined ? L.burnzoneFrame(ctx.root, z) : L.burnzoneWord(ctx.root, word, z, whole), command);
}

export const command: Command = {
  name: "burnzone",
  group: "workflow",
  family: "register",
  order: 100,
  ids: { "": "in.id" },
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["all"],
  aspects: { ready: "here", near: "here" },
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the work an agent may take with nobody watching, and what keeps the rest out",
  usage: [
    "burnzone [--where S] [--json]         what an agent may work with nobody watching (agent-owned, ready, not P0, not protected,",
    "                                      checkable), and near items by what keeps them out. No flag lets one past the gates every change meets",
    "burnzone [ready|near] [--all]         one of the two lists (--all: every id)",
  ],
  reads: ["items", "sprint"],
  facts: ["lane"],
  run: burnzoneRun,
};
