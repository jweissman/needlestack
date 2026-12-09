// hs land (NS-295: one file per command, NS-382: the directory is the registry).

import { one, runCapability } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function landRun(call: Call): Promise<number | undefined> {
  const { o, root, json, action } = call;
  const ctx = await call.context();
  if (!action) throw new Error("usage: hs land LANE... | hs land CHANGE");
  const landing = await import("../../land.ts");
  const names = o.words.slice(1);
  // Lanes and branches land here; anything else goes to the repository's own [land] support, if it has one.
  if (!ctx.config.land?.support || names.length > 1 || (await landing.findChange(root, action))) {
    const l = await landing.land(ctx, names, { into: one(o, "into"), strategy: one(o, "strategy"), dryRun: o.flags.has("dry-run"), acceptConfig: o.flags.has("accept-config") });
    console.log(json ? JSON.stringify(l, null, 2) : landing.renderLanding(l));
    return l.status === "landed" || l.status === "dry-run" ? 0 : 1;
  }
  o.values.set("input", [...(o.values.get("input") ?? []), `change=${action}`]);
  return runCapability(ctx, "land", o, [action!]);
}

export const command: Command = {
  name: "land",
  group: "workflow",
  order: 130,
  mode: "land",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["dry-run", "accept-config"],
  summary: "stack lanes on trunk, gate the batch once, fast-forward, receipt",
  usage: ["land LANE... [--into T] [--strategy rebase-ff|squash|merge] [--dry-run] [--accept-config] [--json]", "                                      stack lanes (or branches) on trunk, gate the batch once, fast-forward, receipt", "land CHANGE                           else, with [land] support, the repository's own landing procedure"],
  beyond: ["git"],
  run: landRun,
};
