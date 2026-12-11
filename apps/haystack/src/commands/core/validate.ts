// hs validate (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import { one, check } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function validateRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  // Dynamic truth (the gists): run the proofs one item, capability or aspect claims, and record the results,
  // which the next quasi-static hs verify reads back. hs validate NS-12 · hs validate pins · hs validate I · all.
  if (!action) {
    await (await import("../_bare.ts")).validateOverview(ctx);
    return 0;
  }
  const { pinsFor, runAtlasPins } = await import("../../pins.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const atlas = (await (await import("../../facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas;
  const only = pinsFor(atlas, action, facts.items);
  if (typeof only === "string") throw new Error(only);
  const results = await runAtlasPins(ctx.root, atlas, ctx.revision, only, (ctx.config as { pins?: { quarantine?: string } }).pins?.quarantine);
  if (json) console.log(JSON.stringify(results, null, 2));
  else {
    if (!results.length) console.log(`no pins claim anything about ${action}: write one under its capability in the atlas`);
    for (const r of results) console.log(`${r.holds ? "✓" : "✗"} ${r.name}${r.holds ? "" : `  ${r.detail.join("; ")}`}`);
    if (results.length) console.log(`\n${results.filter((r) => r.holds).length} of ${results.length} claim(s) about ${action} hold · recorded for hs verify`);
  }
  return results.every((r) => r.holds) ? 0 : 1;
}

export const command: Command = {
  name: "validate",
  group: "core",
  order: 130,
  mode: "check",
  summary: "run the proofs the pins about an item, capability or aspect claim, and record them",
  usage: ["validate ITEM|CAPABILITY|ASPECT|all [--json]", "                                      run the proofs those pins claim (dynamic truth) and record the results,", "                                      which the next hs verify reads; a quarantined spec's proofs do not hold"],
  reads: ["pins"],
  beyond: ["proof runs"],
  examples: ["validate NS-326", "validate all --json"],
  see: ["pins", "pin", "verify"],
  run: validateRun,
};
