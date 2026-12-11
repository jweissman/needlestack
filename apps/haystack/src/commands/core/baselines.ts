// hs baselines (NS-295: one file per command, NS-382: the directory is the registry).

import { join } from "node:path";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function baselinesRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  // Held numbers the repository already checks in (the gists: every JSON baseline, ratchet and census file is
  // bronze evidence), read whether or not hs gates on them; each says whether a [ratchet.*] names it.
  const { discover } = await import("../../init.ts");
  const d = await discover(ctx.root);
  const named = new Set([...Object.values(ctx.config.ratchet ?? {}), ...Object.values(ctx.config.boundary ?? {})].map((r) => r.baseline).filter(Boolean));
  const numbers = (v: unknown, at = ""): [string, number][] =>
    typeof v === "number" ? [[at || "value", v]] : v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => numbers(x, at ? `${at}.${k}` : k)) : [];
  const rows = [];
  for (const path of d.baselines) {
    let held: [string, number][] = [];
    let valid = true;
    try {
      held = numbers(await Bun.file(join(ctx.root, path)).json());
    } catch {
      valid = false;
    }
    rows.push({ path, valid, gated: named.has(path), held });
  }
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
  order: 170,
  mode: "show",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "held numbers already checked in, and whether a ratchet gates each",
  usage: ["baselines [--json]                    held numbers already checked in (JSON baseline, ratchet and census files),", "                                      whether a ratchet gates each; not valid JSON exits 1"],
  beyond: ["files"],
  run: baselinesRun,
};
