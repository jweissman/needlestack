import type { Report } from "../../report.ts";
import type { RunContext } from "../../run-context.ts";
import type { Call, Command } from "../registry.ts";

/** An item as `hs register show` prints it; anything else hs has a name for, as `hs info` does (NS-1042). With no name, the item made last. */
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
  } else if (await otherThing(ctx, ids)) return call.commands.find("info")!.run(call);
  return (await import("./_register.ts")).register(ctx, { ...o, words: ["register", "show", ...ids] });
}

/** Whether these words name something that is no item. What is written as an id is one, there or not, and the register is not read twice to learn it; but S-49 is how a sprint is written, too. */
async function otherThing(ctx: RunContext, words: string[]): Promise<boolean> {
  if (words.every((w) => /^(?!S-)[A-Z][A-Z0-9]*-\d+$/.test(w))) return false;
  const { readRegister } = await import("../../register.ts");
  const written = new Set((await readRegister(ctx.root, ctx.config.register)).items.map((i) => i.id));
  return !words.some((w) => written.has(w));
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
  // As hs context: a thing and not a report, so there is no word of it to open.
  aspects: {},
  summary: "look at anything by its name: an item, a file, a lane, a landing, a sprint, a decision, a capability, a word; alone, the item made last",
  booleans: ["why", "all"],
  usage: [
    "show [ID ...] [--why] [--json]        the items, as hs register show prints them",
    "                                      (no ID: the item made last, and how that was told)",
    "show [KIND] NAME [--all] [--json]     anything else hs has a name for, as hs info says it; a KIND before NAME",
    "                                      (capability, word, decision, sprint, landing, lane, file) picks one meaning where it has two",
  ],
  reads: ["items", "item", "atlas", "pins"],
  examples: ["show NS-326", "show README.md", "show"],
  see: ["set", "info", "context"],
  run: showRun,
};
