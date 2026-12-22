import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function factsRun(call: Call): Promise<number | undefined> {
  // The workflow is a word, not a flag: --workflow is hs ci's, and takes no value there, so the shared parser would drop one here.
  const [workflow, ...more] = call.o.words.slice(3);
  if (more.length || (call.action && (call.action !== "refresh" || call.name !== "github"))) return undefined;
  if (call.action) {
    const runs = one(call.o, "runs");
    if (runs !== undefined && !/^[1-9]\d{0,3}$/.test(runs)) {
      console.error("hs facts refresh github: --runs takes a number from 1 to 9999");
      return 2;
    }
    const { refreshGithub } = await import("../../mirror.ts");
    const done = await refreshGithub(call.root, { workflow, event: one(call.o, "event"), runs: runs ? Number(runs) : undefined });
    if (call.json) console.log(JSON.stringify({ schema: 1, ...done }));
    else for (const l of done.lines) console.log(l);
    return done.ok ? 0 : 1;
  }
  const ctx = await call.context();
  const { tables, warehouse, warehousePath } = await import("../../warehouse.ts");
  const db = await warehouse(ctx.root, ctx.config.register);
  if (!db) {
    console.error("hs facts: not a git repository, so hs keeps no history here");
    return 1;
  }
  try {
    const list = tables(db);
    if (call.json) {
      console.log(JSON.stringify({ schema: 1, path: warehousePath(ctx.root), tables: list }, null, 2));
      return 0;
    }
    const day = (at: string | null) => at?.slice(0, 10) ?? "";
    console.log("what happened here, from hs's own logs and the register's history");
    for (const t of list) console.log(`  ${t.table.padEnd(15)} ${String(t.rows).padStart(7)} rows  ${t.rows ? `${day(t.from)} to ${day(t.to)}` : "none yet"}`);
    console.log(`  kept in ${warehousePath(ctx.root)} (SQLite; safe to delete, rebuilt from its sources)`);
    return 0;
  } finally {
    db.close();
  }
}

export const command: Command = {
  name: "facts",
  group: "core",
  order: 125,
  mode: "write",
  summary: "the warehouse: receipts, landings, register history and mirrored CI runs in one SQLite file",
  usage: [
    "facts [--json]                        what happened here, by table: rows, and the days they cover",
    "                                      (facts.db is brought up to date from hs's logs and git first; it runs no check)",
    "facts refresh github [WORKFLOW.yml] [--event E] [--runs N]   ask GitHub for the newest completed runs not here yet (30 unless --runs),",
    "                                      their jobs, failed steps and JUnit results, and the open pull requests (GITHUB_TOKEN or GH_TOKEN)",
  ],
  beyond: ["receipts", "readings", "landings", "register history", "GitHub Actions"],
  examples: ["facts", "facts refresh github nightly.yml --runs 14"],
  see: ["stats", "measure", "landing", "ci"],
  antonym: "none: it is a copy; delete facts.db and the next hs facts rebuilds it",
  run: factsRun,
};
