import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";

/** `hs register show`, run from here: one implementation, two places to type it. With no ID, of the item made last. */
async function showRun(call: Call): Promise<Report | number | undefined> {
  const ctx = await call.context();
  const { o } = call;
  let ids = o.words.slice(1);
  if (!ids.length) {
    const { readRegister } = await import("../../register.ts");
    const { items } = await readRegister(ctx.root, ctx.config.register);
    if (!items.length) return empty(call);
    const { item, rule } = (await import("./_latest.ts")).latest(ctx.root, items);
    // On stderr, so that stdout is what `hs show ID` prints.
    console.error(`hs show: ${item.id}, ${rule}`);
    ids = [item.id];
  }
  return (await import("./_register.ts")).register(ctx, { ...o, words: ["register", "show", ...ids] });
}

/** No item yet: say so, then what hs stats shows. */
async function empty(call: Call): Promise<Report | number | undefined> {
  const said = 'the register has no item yet: hs bug "…" or hs feature "…" files the first';
  console.error(`hs show: ${said}`);
  const stats = call.commands.find("stats")!;
  return stats.run({ ...call, subject: "stats", action: undefined, name: undefined, o: { ...call.o, words: ["stats"] } });
}

export const command: Command = {
  name: "show",
  group: "core",
  family: "register",
  order: 31,
  mode: "show",
  // As hs context: an item and not a report, so there is no word of it to open.
  aspects: {},
  summary: "look at an item (hs register show); alone, the one made last",
  booleans: ["why"],
  usage: [
    "show [ID ...] [--why] [--json]        the items, as hs register show prints them",
    "                                      (no ID: the item made last, and how that was told)",
  ],
  reads: ["items", "item"],
  examples: ["show NS-326", "show"],
  see: ["set", "register", "context"],
  run: showRun,
};
