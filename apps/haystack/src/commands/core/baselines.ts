import { collecting } from "../../observation.ts";
import type { Call, Command } from "../registry.ts";

async function baselinesRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = collecting(await call.context());
  // Held numbers the repository already checks in (the gists: every JSON baseline, ratchet and census file is
  // bronze evidence), read whether or not hs gates on them; each says whether a [ratchet.*] names it.
  const { heldNumbers } = await import("../../init.ts");
  const rows = await heldNumbers(ctx.root, ctx.config);
  if (json) return console.log(JSON.stringify(rows, null, 2)), 0;
  if (!rows.length) return console.log("no baseline, ratchet or census files found (**/*{baseline,ratchet,census}*.json)"), 0;
  for (const r of rows)
    console.log(`${r.valid ? (r.gated ? "✓" : "·") : "✗"} ${r.path}${r.valid ? `  ${r.held.slice(0, 4).map(([k, v]) => `${k} ${v}`).join(" · ")}${r.held.length > 4 ? ` · +${r.held.length - 4} more` : ""}` : "  not valid JSON"}${r.gated ? "  (a ratchet gates it)" : ""}`);
  console.log("\n✓ gated by a [ratchet.*] · held but not gated: hs ratchet add NAME --command CMD --apply adopts one");
  return rows.every((r) => r.valid) ? 0 : 1;
}

export const command: Command = {
  name: "baselines",
  group: "core",
  family: "proof",
  order: 170,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "held numbers already checked in, and whether a ratchet gates each",
  usage: ["baselines [--json]                    held numbers already checked in (JSON baseline, ratchet and census files),", "                                      whether a ratchet gates each; not valid JSON exits 1"],
  facts: ["ratchet"],
  run: baselinesRun,
};
