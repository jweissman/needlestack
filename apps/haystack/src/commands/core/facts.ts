import type { Call, Command } from "../registry.ts";

async function factsRun(call: Call): Promise<number | undefined> {
  if (call.action) return undefined;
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
  mode: "show",
  summary: "the warehouse: receipts, readings, landings and register history in one SQLite file",
  usage: [
    "facts [--json]                        what happened here, by table: rows, and the days they cover",
    "                                      (facts.db is brought up to date from hs's logs and git first; it runs no check)",
  ],
  beyond: ["receipts", "readings", "landings", "register history"],
  examples: ["facts", "facts --json"],
  see: ["stats", "measure", "landing"],
  antonym: "none: it is a copy; delete facts.db and the next hs facts rebuilds it",
  run: factsRun,
};
