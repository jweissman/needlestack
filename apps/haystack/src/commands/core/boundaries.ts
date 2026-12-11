// hs boundaries (NS-295: one file per command, NS-382: the directory is the registry).

import { check } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function boundariesRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  // The architecture as a check (boundaries.ts): which imports cross a line, and which files knot together.
  const { checkBoundary, renderBoundary, updateBaseline } = await import("../../boundaries.ts");
  const all = Object.entries(ctx.config.boundary ?? {}).filter(([n]) => !action || n === action);
  if (!all.length) {
    console.log(action ? `no boundary ${action} (.haystack [boundary.${action}])` : "no boundaries declared: add [boundary.NAME] modules = {…} allow = {…} to .haystack (docs/ontology.md#boundaries)");
    return action ? 2 : 0;
  }
  let code = 0;
  const results = [];
  for (const [n, b] of all) {
    const r = await checkBoundary(ctx.root, n, b);
    if (o.flags.has("update") || o.flags.has("adopt")) {
      const next = updateBaseline(ctx.root, b, r, o.flags.has("adopt"));
      console.error(`${n}: baseline now ${next.violations.length} known violation(s), knot ${next.knot} → ${b.baseline}`);
    }
    if (r.status === "regressed" && !o.flags.has("adopt")) code = 1;
    results.push(r);
    if (!json) console.log(renderBoundary(r, { all: o.flags.has("all") }));
  }
  if (json) console.log(JSON.stringify(results, null, 2));
  return code;
}

export const command: Command = {
  name: "boundaries",
  aliases: ["boundary"],
  group: "core",
  order: 150,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["adopt", "update", "all"],
  summary: "module boundaries: imports crossing a line, cycles, the largest knot",
  usage: ["boundaries [NAME] [--all] [--update|--adopt] [--json]", "                                      module boundaries: imports crossing a line, module cycles, the largest knot", "                                      of files; a ratchet over the set of violations (--adopt writes the first baseline)"],
  beyond: ["import graph"],
  examples: ["boundaries", "boundaries layers --json"],
  see: ["domains", "verify", "lint"],
  run: boundariesRun,
};
