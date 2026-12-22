import { memoUntilRun } from "../../gitmemo.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

type Context = Awaited<ReturnType<Call["context"]>>;

/** The warehouse, brought up to date; says why when there is none. */
async function opened(ctx: Context) {
  const db = await (await import("../../warehouse.ts")).warehouse(ctx.root, ctx.config);
  if (!db) console.error("hs facts: not a git repository, so hs keeps no history here");
  return db;
}

async function question(call: Call, how: "report" | "query", words: string[]): Promise<number | undefined> {
  const q = await import("../../fact-reports.ts");
  const ctx = await call.context();
  const all = q.reportsOf(ctx.config.report);
  const [first, ...rest] = words;
  if (!first) {
    if (how === "query") return undefined;
    const list = Object.entries(all).map(([name, r]) => ({ name, description: r.description ?? "", params: r.params ?? {} }));
    if (call.json) console.log(JSON.stringify({ schema: 1, reports: list }, null, 2));
    else for (const r of list) console.log(`  ${r.name.padEnd(16)} ${r.description}${Object.keys(r.params).length ? `\n${" ".repeat(19)}${Object.entries(r.params).map(([k, v]) => `${k}=${v}`).join(" ")}` : ""}`);
    return 0;
  }
  const report = how === "report" && Object.hasOwn(all, first) ? all[first] : undefined;
  if (how === "report" && !report) {
    console.error(`hs facts report: no report "${first}": ${Object.keys(all).join(", ")}`);
    return 2;
  }
  try {
    const params = { ...report?.params, ...q.given(rest) };
    return await answer(call, ctx, report?.sql ?? first, params, report && first);
  } catch (e) {
    if (!(e instanceof q.QuestionError)) throw e;
    console.error(`hs facts ${how}: ${e.message}`);
    return 2;
  }
}

/** Asks, and prints the rows with what they cannot show. Only a question of what happened brings the warehouse up to date. */
async function answer(call: Call, ctx: Context, sql: string, params: Record<string, string | number>, report?: string, about = sql, dense = false): Promise<number> {
  const q = await import("../../fact-reports.ts");
  const { FACT_TABLES, warehousePath } = await import("../../warehouse.ts");
  const { current } = await import("../../current.ts");
  let path = ":memory:";
  if ([...FACT_TABLES, "source"].some((t) => new RegExp(`(?<![.\\w])${t}\\b`, "i").test(about))) {
    const db = await opened(ctx);
    if (!db) return 1;
    db.close();
    path = warehousePath(ctx.root)!;
  }
  const now = await current(ctx, about);
  const got = q.ask(path, sql, params, now.fill);
  const ci = /\b(ci_run|ci_job|test_file|test_case)\b/.test(about);
  const notes = [...now.notes, ...(ci ? q.caveats(path, params.workflow === undefined ? undefined : String(params.workflow), typeof params.runs === "number" ? params.runs : undefined) : [])];
  if (call.json) console.log(JSON.stringify({ schema: 1, ...(report ? { report } : {}), params, ...got, notes }, null, 2));
  else console.log([...q.table(got, 40, dense), ...notes.map((n) => `  · ${n}`)].join("\n"));
  return 0;
}

/** hs facts TABLE: the register's own flags over any table (ask.ts). */
async function tableAsked(call: Call, table: string): Promise<number | undefined> {
  const { o } = call;
  const q = await import("../../fact-reports.ts");
  const { CURRENT } = await import("../../fact-tables.ts");
  const { columnsOf, FACT_TABLES } = await import("../../warehouse.ts");
  const all = [...Object.keys(CURRENT), ...FACT_TABLES];
  if (!all.includes(table)) {
    console.error(`hs facts: no table "${table}": ${all.join(", ")} (or report, query, refresh)`);
    return 2;
  }
  if (o.words.length > 2) {
    console.error(`hs facts ${table}: "${o.words[2]}" is no word of it: a condition is --where "FIELD = VALUE"`);
    return 2;
  }
  const { askSql } = await import("../../ask.ts");
  const list = (flag: string) => {
    const said = one(o, flag)?.split(",").map((f) => f.trim()).filter(Boolean);
    if ((o.flags.has(flag) || o.values.has(flag)) && !said?.length) throw new q.QuestionError(`--${flag} needs a field, or fields separated by commas`);
    return said;
  };
  try {
    for (const f of ["where", "order", "limit"]) if (o.flags.has(f)) throw new q.QuestionError(`--${f} needs a value`);
    const limit = one(o, "limit");
    if (limit !== undefined && !/^[1-9]\d*$/.test(limit)) throw new q.QuestionError("--limit takes a number from 1");
    const names = CURRENT[table as keyof typeof CURRENT]?.split(", ") ?? columnsOf(table);
    let sql: string;
    try {
      sql = askSql(table, names, { where: one(o, "where"), by: list("by"), fields: list("fields"), order: one(o, "order"), limit: limit ? Number(limit) : undefined, ids: o.flags.has("ids") });
    } catch (e) {
      throw e instanceof q.QuestionError ? e : new q.QuestionError((e as Error).message);
    }
    return await answer(call, await call.context(), sql, {}, undefined, table, !list("fields"));
  } catch (e) {
    if (!(e instanceof q.QuestionError)) throw e;
    console.error(`hs facts ${table}: ${e.message}`);
    return 2;
  }
}

async function factsRun(call: Call): Promise<number | undefined> {
  const words = call.o.words.slice(2);
  if (call.action === "report" || call.action === "query") return memoUntilRun(() => question(call, call.action as "report" | "query", words));
  if (call.action === "refresh" && words[0] === "register" && words.length === 1) {
    const commits = one(call.o, "commits");
    if (commits !== undefined && !/^[1-9]\d{0,3}$/.test(commits)) {
      console.error("hs facts refresh register: --commits takes a number from 1 to 9999");
      return 2;
    }
    const ctx = await call.context();
    const done = await (await import("../../item-history.ts")).refreshRegister(ctx.root, ctx.config, commits ? Number(commits) : undefined);
    if (call.json) console.log(JSON.stringify({ schema: 1, ...done }));
    else for (const l of done.lines) console.log(l);
    return done.ok ? 0 : 1;
  }
  // The workflow is a word, not a flag: --workflow is hs ci's, and takes no value there, so the shared parser would drop one here.
  const [where, workflow, ...more] = words;
  if (call.action && call.action !== "refresh") return memoUntilRun(() => tableAsked(call, call.action!));
  if (more.length || (call.action && where !== "github")) return undefined;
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
  const { tables, warehousePath } = await import("../../warehouse.ts");
  const { CURRENT } = await import("../../fact-tables.ts");
  const db = await opened(ctx);
  if (!db) return 1;
  try {
    const list = tables(db);
    if (call.json) {
      console.log(JSON.stringify({ schema: 1, path: warehousePath(ctx.root), tables: list, current: CURRENT }, null, 2));
      return 0;
    }
    const day = (at: string | null) => at?.slice(0, 10) ?? "";
    console.log("what happened here, from hs's own logs and the register's history");
    for (const t of list) console.log(`  ${t.table.padEnd(15)} ${String(t.rows).padStart(7)} rows  ${t.rows ? `${day(t.from)} to ${day(t.to)}` : "none yet"}\n${" ".repeat(18)}${t.columns.join(" ")}`);
    console.log("what is so now in this checkout, read when a question names it");
    for (const [t, columns] of Object.entries(CURRENT)) console.log(`  ${t.padEnd(15)} ${columns.replaceAll(",", "")}`);
    console.log('  ask: hs facts TABLE --where "FIELD = VALUE" --by FIELD · hs facts report (the named questions) · hs facts query SQL');
    console.log(`  kept in ${warehousePath(ctx.root)} (SQLite; safe to delete, rebuilt from its sources)`);
    return 0;
  } finally {
    db.close();
  }
}

export const command: Command = {
  name: "facts",
  group: "core",
  family: "repo",
  order: 125,
  ids: { report: "reports.name", ...Object.fromEntries(["item", "capability", "pin", "proves", "ratchet", "spec", "reads", "changed", "receipt", "reading", "landing_change", "item_event", "item_commit", "number_event", "ci_job", "test_file", "test_case"].map((t) => [t, "rows.id"])) },
  mode: "write",
  summary: "the warehouse: receipts, landings, register history and mirrored CI runs in one SQLite file, joined to what is so now",
  undo: { "": "none: it is a copy; delete facts.db and the next hs facts rebuilds it" },
  usage: [
    "facts [--json]                        what happened here, by table: rows, and the days they cover",
    "                                      (facts.db is brought up to date from hs's logs and git first; it runs no check)",
    "facts TABLE [--where S] [--by F[,F]] [--fields F[,F]] [--order [-]F] [--limit N] [--ids] [--json]   one table, asked as the register is:",
    "                                      hs facts test_file --where \"failed > 0 and at >= -7d\" --by file (docs/haystack/facts.md)",
    "facts report [NAME [PARAM=VALUE ...]] [--json]   the named questions, or one's answer: failing specs, red jobs, slower specs, flakes;",
    "                                      what your changes put at stake, one capability whole, pins that keep failing in CI;",
    "                                      one item from first to last (item id=X-1), items whose proof is red (broken-items), what items cost and moved",
    "                                      ([report.NAME] in .haystack adds one: sql, description, params)",
    "facts query SQL [PARAM=VALUE ...] [--json]   one SELECT over the tables, read-only; $name in it is a parameter",
    "facts refresh github [WORKFLOW.yml] [--event E] [--runs N]   ask GitHub for the newest completed runs not here yet (30 unless --runs),",
    "                                      their jobs, failed steps and JUnit results, and the open pull requests (GITHUB_TOKEN or GH_TOKEN)",
    "facts refresh register [--commits N]   where the register comes through a provider: run it at the newest trunk commits that could have changed it",
    "                                      (50 unless --commits), in throwaway worktrees, and keep what changed from one to the next",
  ],
  beyond: ["receipts", "readings", "landings", "register history", "GitHub Actions"],
  examples: ["facts item --where \"state = open\" --by epic", "facts report item id=NS-674", "facts report failing-specs workflow=nightly.yml times=3 seconds=5"],
  see: ["stats", "measure", "landing", "ci"],
  run: factsRun,
};
