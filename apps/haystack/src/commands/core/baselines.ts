import { collecting } from "../../observation.ts";
import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";

async function baselinesRun(call: Call): Promise<Report> {
  const { o, json, action: word } = call;
  if (word !== undefined && json) throw new Error("--json takes no word here: hs baselines --json has all of them");
  const ctx = collecting(await call.context());
  // Held numbers the repository already checks in (the gists: every JSON baseline, ratchet and census file is
  // bronze evidence), read whether or not hs gates on them; each says whether a [ratchet.*] names it.
  const { heldNumbers } = await import("../../init.ts");
  const rows = await heldNumbers(ctx.root, ctx.config);
  // --json has always exited 0, also where a file is not valid JSON.
  const exit = json || rows.every((r) => r.valid) ? 0 : 1;
  const whole = o.flags.has("all");
  if (word === undefined && whole && rows.length) {
    const lines = rows.map((r) => `${r.valid ? (r.gated ? "✓" : "·") : "✗"} ${r.path}${r.valid ? `  ${r.held.slice(0, 4).map(([k, v]) => `${k} ${v}`).join(" · ")}${r.held.length > 4 ? ` · +${r.held.length - 4} more` : ""}` : "  not valid JSON"}${r.gated ? "  (a ratchet gates it)" : ""}`);
    return { data: rows, page: [...lines, "\n✓ gated by a [ratchet.*] · held but not gated: hs ratchet add NAME --command CMD --apply adopts one"].join("\n"), exit };
  }
  const L = await import("../../lists.ts");
  return { data: rows, page: word === undefined ? L.baselinesFrame(ctx.root, rows) : L.baselinesWord(ctx.root, word, rows, whole), of: command, exit };
}

export const command: Command = {
  name: "baselines",
  group: "core",
  family: "proof",
  order: 170,
  mode: "show",
  booleans: ["all"],
  aspects: { checked: "here", unchecked: "here", invalid: "here" },
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "held numbers already checked in, and whether a ratchet gates each",
  usage: [
    "baselines [--json]                    held numbers already checked in (JSON baseline, ratchet and census files),",
    "                                      and whether a ratchet checks each; not valid JSON exits 1",
    "baselines [checked|unchecked|invalid] [--all]   one of those lists",
    "baselines --all                       every file with its first numbers",
  ],
  facts: ["ratchet"],
  run: baselinesRun,
};
