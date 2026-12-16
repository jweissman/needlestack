// hs evolve (NS-295: one file per command, NS-382: the directory is the registry).

import { one } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function evolveRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  // An evolutionary cycle for the brief (evolve.ts): N variants on one item, each in its own lane, scored.
  const E = await import("../evolve.ts");
  if (!action || action === "history") {
    const rows = E.readEvolution(ctx.root);
    if (json) return console.log(JSON.stringify(rows, null, 2)), 0;
    const cycles = [...new Set(rows.map((r) => r.cycle))];
    for (const c of cycles) console.log(`${E.renderEvolution(c, rows.filter((r) => r.cycle === c).sort((a, b) => b.score - a.score))}\n`);
    if (!cycles.length) console.log("no cycles yet: hs evolve ITEM (a judge in .git/haystack/judges/ITEM.test.ts scores them best)");
    return 0;
  }
  const num = (k: string) => (one(o, k) === undefined ? undefined : Number(one(o, k)));
  const parent = one(o, "genes")?.split(",").map((g) => g.trim()).filter(Boolean);
  const r = await E.evolve(ctx, { item: action, n: num("n"), parallel: num("parallel"), profile: one(o, "profile"), timeoutSec: num("timeout"), judgeDir: one(o, "judge-dir"), parent, keepAll: o.flags.has("keep-all") }, {
    emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
    cancelled: () => false,
  });
  console.log(json ? JSON.stringify(r, null, 2) : E.renderEvolution(r.cycle, r.ranked));
  return 0;
}

export const command: Command = {
  name: "evolve",
  group: "agents",
  order: 80,
  mode: "dispatch",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["keep-all"],
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "an evolutionary cycle for the agent brief: variants work one item, scored",
  flags: ["judge-dir"],
  usage: ["evolve ITEM [--n 10] [--parallel 3] [--profile local] [--timeout S] [--genes a,b] [--keep-all]", "                                      an evolutionary cycle for the agent brief: N variants (genes) work ITEM in", "                                      their own lanes; gates, a hidden judge (.git/haystack/judges/ITEM.test.ts)", "                                      and the diff score them; the next cycle mutates the winner. evolve history"],
  experimental: true,
  run: evolveRun,
};
