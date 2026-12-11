// hs ci (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import { one, patchFile, register, check } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function ciRun(call: Call): Promise<number | undefined> {
  const { o, root, json, name } = call;
  const ctx = await call.context();
  const ci = await import("../../ci.ts");
  if (o.flags.has("workflow")) {
    const hs = (await Bun.file(`${root}/bin/hs`).exists()) ? "bun bin/hs" : "bunx hs";
    if (!o.flags.has("apply")) {
      console.log(`${ci.workflow(hs, (await import("../../version.ts")).pinnable())}\n# dry run: re-run with --apply to write .github/workflows/haystack.yml`);
      return 0;
    }
    return patchFile(root,".github/workflows/haystack.yml", ci.workflow(hs, (await import("../../version.ts")).pinnable()), "wrote .github/workflows/haystack.yml", o.flags.has("apply"));
  }
  const { readAtlas } = await import("../../facts.ts");
  const { checkAtlasPins } = await import("../../pins.ts");
  const { measureRatchets } = await import("../../execute.ts");
  const { asPins } = await import("../../providers.ts");
  const base = ci.mergeBase(root, one(o, "base") ?? process.env.HAYSTACK_CI_BASE ?? "origin/main");
  const changed = ci.changedFiles(root, base);
  const items = (await readRegister(root, ctx.config.register)).items;
  // Provided pins count too (NS-317, once NS-311): touched by the proof locations their manifests name.
  const read = await readAtlas(root, ctx.config, items);
  const atlas = read.atlas;
  const atlasChanged = !!ctx.config.atlas?.source && changed.includes(ctx.config.atlas.source);
  const report = {
    base,
    changed,
    pins: ci.touchedPins(atlas, [...(await checkAtlasPins(root, atlas, ctx.revision)), ...asPins(read.providers)], changed, atlasChanged),
    ratchets: await measureRatchets(ctx),
    items: ci.registerChanges(ci.registerAt(root, ctx.config.register ?? {}, base), items, ci.commitMessages(root, base)),
    unclaimed: (await (await import("../../assess.ts")).gather(ctx, { base })).unclaimed,
  };
  console.log(json ? JSON.stringify(report, null, 2) : ci.renderComment(report));
  return ci.failed(report) ? 1 : 0;
}

export const command: Command = {
  name: "ci",
  group: "core",
  order: 160,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["workflow"],
  summary: "the pull request comment: touched pins, ratchet deltas, items since a base",
  usage: ["ci [--base REF] [--json]              PR comment: touched pins, ratchet deltas, register items since REF", "ci --workflow [--apply]               a GitHub Action that gates on verify and posts that comment"],
  reads: ["atlas", "items", "pins", "readings"],
  beyond: ["git diff"],
  examples: ["ci --base main", "ci --workflow"],
  see: ["verify", "assess", "pins"],
  run: ciRun,
};
