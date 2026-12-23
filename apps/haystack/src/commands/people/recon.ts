import { basename } from "node:path";
import { show } from "../../frame.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function reconRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  const { recon } = await import("../../recon.ts");
  const r = await recon(ctx, one(o, "days") ? Number(one(o, "days")) : undefined);
  if (json) console.log(JSON.stringify(r, null, 2));
  else {
    return show({
      name: "RECON",
      about: `${basename(ctx.root)} · last ${r.window_days}d`,
      aspects: [
        { name: "files", value: [`${r.files.tracked} tracked files`, `${r.markers.todo} TODO`, `${r.markers.fixme} FIXME`] },
        { name: "tests", value: `${r.tests.files} test files for ${r.tests.source_files} source files (${r.tests.ratio})` },
        { name: "areas", value: r.files.by_area.map((a) => `${a.area} ${a.files}${a.tests ? ` (${a.tests} tests)` : ""}`) },
        { name: "hotspots", value: r.hotspots.length ? r.hotspots.map((h) => `${h.path} ×${h.commits}`) : "none" },
        { name: "largest", value: r.largest.map((l) => `${l.path} ${l.lines}`) },
        { name: "authorship", value: [`${r.authorship.commits} commits`, `${r.authorship.agent} by agents${Object.keys(r.authorship.agents).length ? ` (${Object.entries(r.authorship.agents).map(([a, n]) => `${a} ${n}`).join(", ")})` : ""}`, `${r.authorship.human} other`] },
      ],
    }, command, action);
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
  asks: ["trunk_commit", "file_change"],
  facts: ["file"],
  examples: ["recon", "recon --days 90"],
  aspects: { files: "here", tests: "here", areas: "here", hotspots: "repo hotspots", largest: "here", authorship: "here", boundaries: "boundaries", domains: "domains", riskiest: "facts report code-risk" },
  see: ["repo", "domains", "stats"],
  run: reconRun,
};
