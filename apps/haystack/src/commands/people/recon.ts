import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function reconRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { recon } = await import("../../recon.ts");
  const r = await recon(ctx.root, ctx.config, one(o, "days") ? Number(one(o, "days")) : undefined);
  if (json) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`${r.files.tracked} tracked files · ${r.tests.files} test files for ${r.tests.source_files} source files (${r.tests.ratio}) · ${r.markers.todo} TODO · ${r.markers.fixme} FIXME`);
    console.log(`areas      ${r.files.by_area.map((a) => `${a.area} ${a.files}${a.tests ? `/${a.tests}t` : ""}`).join(" · ")}`);
    console.log(`hotspots   ${r.hotspots.map((h) => `${h.path} ×${h.commits}`).join(" · ") || "none"}   (last ${r.window_days}d)`);
    console.log(`largest    ${r.largest.map((l) => `${l.path} ${l.lines}`).join(" · ")}`);
    console.log(`authorship ${r.authorship.commits} commits · ${r.authorship.agent} by agents${Object.keys(r.authorship.agents).length ? ` (${Object.entries(r.authorship.agents).map(([a, n]) => `${a} ${n}`).join(", ")})` : ""} · ${r.authorship.human} other`);
  }
  return 0;
}

export const command: Command = {
  name: "recon",
  group: "people",
  family: "repo",
  order: 50,
  mode: "show",
  summary: "a repository portrait: areas, tests, hotspots, largest, authorship",
  usage: ["recon [--days N] [--json]             repository portrait: areas, tests, hotspots, largest, authorship"],
  facts: ["trunk_commit", "file_change", "file"],
  examples: ["recon", "recon --days 90"],
  see: ["repo", "domains", "stats"],
  run: reconRun,
};
