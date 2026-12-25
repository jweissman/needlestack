// hs db (NS-939): the SQLite file under hs facts, for programs and for a person who knows SQL. The tables of history are kept in the file;
// those of what is so now are read from the checkout when a question names them, and are listed beside them.

import type { Database } from "bun:sqlite";
import { memoUntilRun } from "../../gitmemo.ts";
import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";

export const DB_SCHEMA = 1;

interface Column { name: string; type: string }
interface Table {
  table: string;
  /** false: read from the checkout when a question names it, so not in the file and not counted. */
  kept: boolean;
  rows: number | null;
  columns: Column[];
}

async function tablesIn(db: Database): Promise<Table[]> {
  const { CURRENT } = await import("../../fact-tables.ts");
  const names = (db.query("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").all() as { name: string }[]).map((t) => t.name);
  const kept = names.map((table) => ({
    table,
    kept: true,
    rows: (db.query(`select count(*) n from "${table}"`).get() as { n: number }).n,
    columns: db.query("select name, type from pragma_table_info(?)").all(table) as Column[],
  }));
  const now = Object.entries(CURRENT).map(([table, columns]) => ({ table, kept: false, rows: null, columns: columns.split(", ").map((name) => ({ name, type: "" })) }));
  return [...kept, ...now].sort((a, b) => a.table.localeCompare(b.table));
}

const none = () => (console.error("hs db: not a git repository, so hs keeps no database here"), 1);

/** Every table, the file brought up to date first; undefined where there is none to open. */
async function allTables(call: Call): Promise<Table[] | undefined> {
  const ctx = await call.context();
  const db = await (await import("../../warehouse.ts")).warehouse(ctx.root, ctx.config);
  if (!db) return undefined;
  try {
    return await tablesIn(db);
  } finally {
    db.close();
  }
}

async function list(call: Call): Promise<Report | number> {
  const tables = await allTables(call);
  if (!tables) return none();
  const wide = Math.max(...tables.map((t) => t.table.length));
  const page = tables.map((t) => `${t.table.padEnd(wide)}  ${t.kept ? `${t.rows} rows` : "read when asked"}`).join("\n");
  return { data: { schema: DB_SCHEMA, tables: tables.map(({ table, kept, rows }) => ({ table, kept, rows })) }, page };
}

async function schema(call: Call, table: string | undefined): Promise<Report | number> {
  const tables = await allTables(call);
  if (!tables) return none();
  const wanted = table === undefined ? tables : tables.filter((t) => t.table === table);
  if (!wanted.length) {
    console.error(`hs db schema: no table "${table}": ${tables.map((t) => t.table).join(", ")}`);
    return 2;
  }
  const page = wanted.map((t) => `${t.table}${t.kept ? "" : "  (read when asked, not in the file)"}\n${t.columns.map((c) => `  ${c.name}${c.type ? ` ${c.type.toLowerCase()}` : ""}`).join("\n")}`).join("\n");
  return { data: { schema: DB_SCHEMA, tables: wanted.map(({ table, kept, columns }) => ({ table, kept, columns })) }, page };
}

/** The file's path, whether or not it has been made: asking where it is makes nothing. */
async function path(call: Call): Promise<Report | number> {
  const { warehousePath } = await import("../../warehouse.ts");
  const file = warehousePath(call.root);
  if (!file) return none();
  const made = await Bun.file(file).exists();
  if (!made) console.error("hs db: not made yet; hs db makes it");
  return { data: { schema: DB_SCHEMA, path: file, made }, page: file };
}

async function dbRun(call: Call): Promise<Report | number | undefined> {
  const words = call.o.words.slice(2);
  const action = call.action;
  if (action === "path") return path(call);
  if (action === "schema") return words.length > 1 ? undefined : schema(call, words[0]);
  if (action === "query") {
    const { question } = await import("../core/facts.ts");
    return memoUntilRun(() => question(call, "query", words, "hs db"));
  }
  return action === undefined ? list(call) : undefined;
}

export const command: Command = {
  name: "db",
  group: "plumbing",
  family: "programs",
  mode: "show",
  // Plumbing: table names and paths are its answer, so there is no report to open a word of.
  aspects: {},
  summary: "the database under hs facts, raw: its tables, their columns, one read-only SELECT, and where the file is",
  usage: [
    "db [--json]                            every table and how many rows the file holds (facts.db is brought up to date first)",
    "db schema [TABLE] [--json]             the columns, of every table or one",
    "db query SQL [PARAM=VALUE ...] [--json]   one SELECT, read-only, as hs facts query asks it",
    "db path [--json]                       the SQLite file (safe to delete: it is rebuilt from its sources)",
  ],
  reads: ["config"],
  plumbing: { schema: DB_SCHEMA, json: "object", exits: { 0: "the answer was written", 1: "not a git repository, so there is no database", 2: "no such table, a query that is not one SELECT, or not a use of the command" } },
  examples: ["db", "db schema item_event", "db query \"select count(*) from receipt\""],
  see: ["facts", "state"],
  run: dbRun,
};
