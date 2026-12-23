import { readRegister } from "../../register.ts";
import { partialWords } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function tidyRun(call: Call): Promise<number | undefined> {
  const { o, json, action: word } = call;
  if (word !== undefined && json) throw new Error("--json takes no word here: hs tidy --json has all of it");
  const ctx = await call.context();
  const { tidy, renderTidy } = await import("../../tidy.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const t = tidy(facts.items);
  if (json) return console.log(JSON.stringify({ ...t, ...(facts.partial.length ? { partial: facts.partial } : {}) }, null, 2)), 0;
  const whole = o.flags.has("all");
  const partial = facts.partial.length ? [`not all is here${partialWords(facts.partial)}`] : [];
  if (word === undefined && whole) return console.log([renderTidy(t, facts.items), ...partial.map((p) => `  ${p}`)].join("\n")), 0;
  const L = await import("../../lists.ts");
  const { show } = await import("../../frame.ts");
  return show(word === undefined ? L.tidyFrame(ctx.root, t, facts.items, partial) : L.tidyWord(ctx.root, word, t, facts.items, whole), command);
}

export const command: Command = {
  name: "tidy",
  group: "workflow",
  family: "register",
  order: 30,
  mode: "show",
  booleans: ["all"],
  aspects: { lookalikes: "here", ownerless: "here", unplaced: "here", partly: "here" },
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "grooming: look-alike items, items with no owner or capability, items partly done",
  usage: [
    "tidy [--json]                         grooming: items that read alike, items with no owner or no capability, items partly done",
    "tidy [lookalikes|ownerless|unplaced|partly] [--all]   one of those lists; items read alike by shared words, so check before merging",
    "tidy --all                            all of it, with the commands that would split each item partly done",
  ],
  reads: ["items"],
  run: tidyRun,
};
