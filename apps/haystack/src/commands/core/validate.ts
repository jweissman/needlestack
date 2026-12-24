import { readRegister } from "../../register.ts";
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
  const { allCapabilities } = await import("../../atlas.ts");
  const { pinsFor, runAtlasPins } = await import("../../pins.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const atlas = (await (await import("../../facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas;
  const only = pinsFor(atlas, action, facts.items);
  if (typeof only === "string") throw new Error(only);
  const results = await runAtlasPins(ctx.root, atlas, ctx.revision, only, (ctx.config as { pins?: { quarantine?: string } }).pins?.quarantine);
  // Pins a provider vouches for are not run here (NS-805): that is said, with what does run them, and nothing passes.
  if (!results.length) {
    const provided = [...allCapabilities(atlas).values()].flatMap(({ cap }) => (cap.provided ?? []).map((pin) => ({ cap: cap.id, pin })));
    const own = provided.filter(({ pin }) => pin.id === action);
    const specs = [...new Set((own.length ? own : provided.filter(({ cap, pin }) => only(cap, pin))).flatMap(({ pin }) => pin.proofs.map((x) => x.file)))];
    if (specs.length) throw new Error(`what is claimed about ${action} is a provider's to prove, so nothing ran: \`hs verify\` asks it; \`hs proofs run ${specs.slice(0, 3).join(" ")}\` runs ${specs.length > 3 ? `the first 3 of the ${specs.length} specs that prove it` : "what proves it"}`);
  }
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
  family: "proof",
  order: 130,
  mode: "check",
  summary: "run the proofs the pins about an item, capability or aspect claim, and record them",
  usage: ["validate ITEM|CAPABILITY|ASPECT|all [--json]", "                                      run the proofs those pins claim (dynamic truth) and record the results,", "                                      which the next hs verify reads; a quarantined spec's proofs do not hold"],
  reads: ["pins"],
  facts: ["spec"],
  acts: ["run what .haystack declares"],
  examples: ["validate NS-326", "validate all --json"],
  see: ["pins", "check", "verify"],
  run: validateRun,
};
