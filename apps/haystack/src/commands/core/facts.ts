import { memoUntilRun } from "../../gitmemo.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

/** The warehouse, brought up to date; says why when there is none. */
async function opened(ctx: Awaited<ReturnType<Call["context"]>>) {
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
  const { warehousePath } = await import("../../warehouse.ts");
  const db = await opened(ctx);
  if (!db) return 1;
  db.close();
  const path = warehousePath(ctx.root)!;
  try {
    const sql = report?.sql ?? first;
    const params = { ...report?.params, ...q.given(rest) };
    const { current } = await import("../../current.ts");
    const now = await current(ctx, sql);
    const answer = q.ask(path, sql, params, now.fill);
    const ci = /\b(ci_run|ci_job|test_file|test_case)\b/.test(sql);
    const notes = [...now.notes, ...(ci ? q.caveats(path, params.workflow === undefined ? undefined : String(params.workflow), typeof params.runs === "number" ? params.runs : undefined) : [])];
    if (call.json) console.log(JSON.stringify({ schema: 1, ...(report ? { report: first } : {}), params, ...answer, notes }, null, 2));
    else console.log([...q.table(answer), ...notes.map((n) => `  · ${n}`)].join("\n"));
    return 0;
  } catch (e) {
    if (!(e instanceof q.QuestionError)) throw e;
    console.error(`hs facts ${how}: ${e.message}`);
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
  if (more.length || (call.action && (call.action !== "refresh" || where !== "github"))) return undefined;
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
  const { CURRENT } = await import("../../current.ts");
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
    console.log("  ask: hs facts report (the named questions) · hs facts query SQL");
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
  ids: { report: "reports.name" },
  mode: "write",
  summary: "the warehouse: receipts, landings, register history and mirrored CI runs in one SQLite file, joined to what is so now",
  undo: { "": "none: it is a copy; delete facts.db and the next hs facts rebuilds it" },
  usage: [
    "facts [--json]                        what happened here, by table: rows, and the days they cover",
    "                                      (facts.db is brought up to date from hs's logs and git first; it runs no check)",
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
  examples: ["facts report item id=NS-674", "facts report at-stake", "facts report failing-specs workflow=nightly.yml times=3 seconds=5"],
  see: ["stats", "measure", "landing", "ci"],
  run: factsRun,
};
