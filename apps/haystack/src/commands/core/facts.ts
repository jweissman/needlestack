import { rmSync } from "node:fs";
import { memoUntilRun } from "../../gitmemo.ts";
import { localState } from "../../state.ts";
import type { Ask } from "../../table-sql.ts";
import { one, wheres } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

type Context = Awaited<ReturnType<Call["context"]>>;

/** The warehouse, brought up to date; says why when there is none. */
async function opened(ctx: Context) {
  const db = await (await import("../../warehouse.ts")).warehouse(ctx.root, ctx.config);
  if (!db) console.error("hs facts: not a git repository, so hs keeps no history here");
  return db;
}

/** A named report or one SELECT, asked and printed. hs db query is the second of these under its own name (`said`, for a refusal). */
export async function question(call: Call, how: "report" | "query", words: string[], said = "hs facts"): Promise<number | undefined> {
  const q = await import("../../fact-reports.ts");
  const ctx = await call.context();
  const all = q.reportsOf(ctx.config.report);
  const [first, ...rest] = words;
  if (!first) {
    if (how === "query") return undefined;
    const list = Object.entries(all).map(([name, r]) => ({ name, description: r.description ?? "", params: r.params ?? {}, needs: q.parametersOf(r.sql).filter((n) => r.params?.[n] === undefined) }));
    if (call.json) console.log(JSON.stringify({ schema: 1, reports: list }, null, 2));
    else for (const r of list) console.log(`  ${r.name.padEnd(16)} ${r.description}${r.needs.length + Object.keys(r.params).length ? `\n${" ".repeat(19)}${[...r.needs.map((n) => `${n}=…`), ...Object.entries(r.params).map(([k, v]) => `${k}=${v}`)].join(" ")}` : ""}`);
    return 0;
  }
  const report = how === "report" && Object.hasOwn(all, first) ? all[first] : undefined;
  if (how === "report" && !report) {
    console.error(`hs facts report: no report "${first}": ${Object.keys(all).join(", ")}`);
    return 2;
  }
  try {
    const given = q.given(rest);
    const word = Object.keys(given).find((k) => typeof report?.params?.[k] === "number" && typeof given[k] !== "number");
    if (word) throw new q.QuestionError(`${word} wants a number, not "${given[word]}"`);
    const params = { ...report?.params, ...given };
    return await answer(call, ctx, report?.sql ?? first, params, report && first);
  } catch (e) {
    if (!(e instanceof q.QuestionError)) throw e;
    console.error(`${said} ${how}: ${e.message}`);
    return 2;
  }
}

/** Asks, and prints the rows with what they cannot show. */
async function answer(call: Call, ctx: Context, sql: string, params: Record<string, string | number>, report?: string, dense = false): Promise<number> {
  const { asked } = await import("../../asking.ts");
  const got = await asked(ctx, sql, params);
  if (!got) return console.error("hs facts: not a git repository, so hs keeps no history here"), 1;
  const { notes, ...rows } = got;
  if (call.json) console.log(JSON.stringify({ schema: 1, ...(report ? { report } : {}), params, ...rows, notes }, null, 2));
  else console.log([...(await import("../../fact-reports.ts")).table(rows, 40, dense), ...notes.map((n) => `  · ${n}`)].join("\n"));
  return 0;
}

/** What may be asked for by name: the tables of what is so now, those of what happened, and the questions. */
export async function names(call: Call): Promise<{ now: string[]; past: string[]; questions: string[] }> {
  const { CURRENT } = await import("../../fact-tables.ts");
  const { FACT_TABLES } = await import("../../warehouse.ts");
  const { reportsOf } = await import("../../fact-reports.ts");
  return { now: Object.keys(CURRENT), past: [...FACT_TABLES], questions: Object.keys(reportsOf((await call.context()).config.report)) };
}

/** hs facts TABLE: the register's own flags over any table (table-sql.ts). `among`: only the rows of these ids, as hs list is given them. */
export async function tableAsked(call: Call, table: string, said = `hs facts ${table}`, among: string[] = []): Promise<number | undefined> {
  const { o } = call;
  const q = await import("../../fact-reports.ts");
  const { CURRENT } = await import("../../fact-tables.ts");
  const { columnsOf, FACT_TABLES } = await import("../../warehouse.ts");
  const all = [...Object.keys(CURRENT), ...FACT_TABLES];
  if (!all.includes(table)) {
    console.error(`hs facts: no table "${table}": ${all.join(", ")} (or report, query, refresh)`);
    return 2;
  }
  const { askSql } = await import("../../table-sql.ts");
  const list = (flag: string) => {
    const said = one(o, flag)?.split(",").map((f) => f.trim()).filter(Boolean);
    if ((o.flags.has(flag) || o.values.has(flag)) && !said?.length) throw new q.QuestionError(`--${flag} needs a field, or fields separated by commas`);
    return said;
  };
  try {
    for (const f of ["where", "order", "limit"]) if (o.flags.has(f)) throw new q.QuestionError(`--${f} needs a value`);
    const limit = one(o, "limit");
    if (limit !== undefined && !/^[1-9]\d*$/.test(limit)) throw new q.QuestionError("--limit takes a number from 1");
    const ctx = await call.context();
    const written = (ask: Ask) => {
      try {
        return askSql(table, (t) => CURRENT[t as keyof typeof CURRENT]?.split(", ") ?? columnsOf(t), ask);
      } catch (e) {
        throw e instanceof q.QuestionError ? e : new q.QuestionError((e as Error).message);
      }
    };
    const sql = written({ where: wheres(o), by: list("by"), fields: list("fields"), order: one(o, "order"), limit: limit ? Number(limit) : undefined, ids: o.flags.has("ids"), among });
    if (among.length) {
      // An id that names nothing is said: "no rows" would read as an answer about it.
      const here = new Set((await (await import("../../asking.ts")).asked(ctx, written({ ids: true, among }), {}))?.rows.map((r) => String(r.id)));
      const lost = among.filter((id) => !here.has(id));
      if (lost.length) console.error(`${said}: no ${table} ${lost.join(", ")}`);
      if (lost.length === among.length) return 2;
    }
    return await answer(call, ctx, sql, {}, undefined, !list("fields"));
  } catch (e) {
    if (!(e instanceof q.QuestionError)) throw e;
    console.error(`${said}: ${e.message}`);
    return 2;
  }
}

async function factsRun(call: Call): Promise<number | undefined> {
  const words = call.o.words.slice(2);
  if (call.action === "report" || call.action === "query") return memoUntilRun(() => question(call, call.action as "report" | "query", words));
  if (call.action === "refresh" && words[0] === "register" && words.length === 1) {
    const [commits, days] = ["commits", "days"].map((f) => one(call.o, f));
    if ([commits, days].some((n) => n !== undefined && !/^[1-9]\d{0,3}$/.test(n)) || (commits && days)) {
      console.error("hs facts refresh register: --commits or --days, one of them, takes a number from 1 to 9999");
      return 2;
    }
    const ctx = await call.context();
    const done = await (await import("../../item-history.ts")).refreshRegister(ctx.root, ctx.config, { commits: commits ? Number(commits) : undefined, days: days ? Number(days) : undefined });
    if (done.reread) {
      // Read again from the first commit: what was passed over is here now.
      const db = await opened(ctx);
      db?.run("delete from source where path glob 'git:*' and path <> 'git:log'");
      db?.close();
      rmSync(localState(ctx.root, "history.json"), { force: true });
    }
    if (call.json) console.log(JSON.stringify({ schema: 1, ok: done.ok, lines: done.lines }));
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
  const { CURRENT, RELATIONS, stepsFrom } = await import("../../fact-tables.ts");
  const db = await opened(ctx);
  if (!db) return 1;
  try {
    const list = tables(db);
    if (call.json) {
      console.log(JSON.stringify({ schema: 1, path: warehousePath(ctx.root), tables: list, current: CURRENT, relations: RELATIONS, steps: Object.fromEntries([...list.map((t) => t.table), ...Object.keys(CURRENT)].map((t) => [t, Object.keys(stepsFrom(t))])) }, null, 2));
      return 0;
    }
    const steps = (t: string) => (Object.keys(stepsFrom(t)).length ? `\n${" ".repeat(18)}→ ${Object.keys(stepsFrom(t)).join(" ")}` : "");
    const day = (at: string | null) => at?.slice(0, 10) ?? "";
    console.log("what happened here, from hs's own logs and the register's history");
    for (const t of list) console.log(`  ${t.table.padEnd(15)} ${String(t.rows).padStart(7)} rows  ${t.rows ? `${day(t.from)} to ${day(t.to)}` : "none yet"}\n${" ".repeat(18)}${t.columns.join(" ")}${steps(t.table)}`);
    console.log("what is so now in this checkout, read when a question names it");
    for (const [t, columns] of Object.entries(CURRENT)) console.log(`  ${t.padEnd(15)} ${columns.replaceAll(",", "")}${steps(t)}`);
    console.log('  → the tables --where may step to: hs facts item --where "state = open and pin.holds = 0"\n  ask: hs facts TABLE --where "FIELD = VALUE" --by FIELD · hs facts report (the named questions) · hs facts query SQL');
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
  ids: { report: "reports.name", TABLE: "rows.id" },
  mode: "write",
  summary: "the warehouse: receipts, landings, register history and mirrored CI runs in one SQLite file, joined to what is so now",
  undo: { "": "none: it is a copy; delete facts.db and the next hs facts rebuilds it" },
  usage: [
    "facts [--json]                        what happened here, by table: rows, and the days they cover",
    "                                      (facts.db is brought up to date from hs's logs and git first; it runs no check)",
    "facts TABLE [--where S] [--by F[,F]] [--fields F[,F]] [--order [-]F] [--limit N] [--ids] [--json]   one table, asked as the register is:",
    "                                      hs facts test_file --where \"failed > 0 and at >= -7d\" --by file (docs/haystack/facts.md)",
    "                                      S may step to a related table: \"pin.holds = 0\", \"not pin (holds = 0 and asks = limit)\", \"pin.spec.state = failed\"",
    "facts report [NAME [PARAM=VALUE ...]] [--json]   the named questions, or one's answer: failing specs, red jobs, slower specs, flakes;",
    "                                      what your changes put at stake, one capability whole, pins that keep failing in CI;",
    "                                      one item from first to last (item id=X-1), items whose proof is red (broken-items), what items cost and moved",
    "                                      ([report.NAME] in .haystack adds one: sql, description, params)",
    "facts query SQL [PARAM=VALUE ...] [--json]   one SELECT over the tables, read-only; $name in it is a parameter",
    "facts refresh github [WORKFLOW.yml] [--event E] [--runs N]   ask GitHub for the newest completed runs not here yet (30 unless --runs),",
    "                                      their jobs, failed steps and JUnit results (without any, the failed tests its log names), the open pull requests and issues (GITHUB_TOKEN or GH_TOKEN)",
    "facts refresh register [--commits N | --days N]   where the register comes through a provider: run it at past trunk commits that could have changed it, in throwaway",
    "                                      worktrees, and keep what changed between them: the newest 50, or where two weeks have more, the last of each day;",
    "                                      in a partial clone: fetch the versions it leaves out",
  ],
  asks: ["receipt", "reading", "landing", "item_event", "trunk_commit", "ci_run"],
  acts: ["ask GitHub"],
  examples: ["facts item --where \"state = open\" --by epic", "facts report item id=NS-674", "facts report failing-specs workflow=nightly.yml times=3 seconds=5"],
  see: ["stats", "measure", "landing", "ci"],
  run: factsRun,
};
