// hs fleet (NS-295: one file per command, NS-382: the directory is the registry).

import { one, need } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function fleetRun(call: Call): Promise<number | undefined> {
  const { o, json, action, name } = call;
  const ctx = await call.context();
  // The repositories you look after, side by side, read-only: health and what is next (fleet.ts).
  const { addToFleet, fleetNext, fleetOf, fleetView, removeFromFleet, renderFleet } = await import("../../fleet.ts");
  const focus = one(o, "focus") as import("../../health.ts").Facet | undefined;
  if (focus && !["defects", "features", "debt"].includes(focus)) throw new Error("--focus is defects, features or debt");
  if (action === "add") {
    const e = addToFleet(name ?? need(o, "path"), one(o, "name"));
    console.log(`added ${e.name} (${e.path}) to your fleet`);
    return 0;
  }
  if (action === "remove") {
    console.log(removeFromFleet(name ?? need(o, "name")) ? `removed ${name}` : `no ${name} in your fleet`);
    return 0;
  }
  const view = await fleetView(fleetOf(ctx.root, ctx.config), { focus, per: action === "next" ? 10 : 3 });
  if (action === "next") {
    const next = fleetNext(view, Number(one(o, "limit") ?? 10));
    if (json) console.log(JSON.stringify(next, null, 2));
    else for (const n of next) console.log(`${n.project.padEnd(14)} ${n.id.padEnd(8)} ${n.pri.padEnd(3)} ${(n.facet ?? "-").padEnd(8)} ${n.for.padEnd(5)} ${n.what.slice(0, 80)}`);
    return 0;
  }
  console.log(json ? JSON.stringify(view, null, 2) : renderFleet(view, { focus }));
  return 0;
}

export const command: Command = {
  name: "fleet",
  group: "people",
  order: 60,
  mode: "write",
  summary: "several repositories side by side: health and next work",
  flags: ["path"],
  usage: ["fleet [--focus F] [--json]            several repositories side by side, read-only: health and next work", "fleet next [--focus defects|features|debt] [--limit N] [--json]", "                                      the next work across the fleet, best first", "fleet add PATH [--name N] | fleet remove NAME", "                                      your own list (~/.haystack/fleet.toml); [fleet] projects in .haystack too"],
  beyond: ["other repositories"],
  examples: ["fleet", "fleet next --limit 5"],
  see: ["stats", "next"],
  antonym: "fleet remove NAME (drops a repository from the list fleet add kept)",
  run: fleetRun,
};
