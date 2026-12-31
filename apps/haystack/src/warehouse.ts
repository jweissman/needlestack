// The warehouse (NS-658, docs/decisions/2026-12-21-a-warehouse-of-facts.md): what happened, kept in one SQLite file so
// history can be joined and counted. It is a projection: the append-only stores and git are the source, every row names
// its source, and deleting facts.db loses nothing. Only a command that asks a question of history opens it; everyday
// reads (hs, next, register, stats) must not import this module, so they never load SQLite.

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { commonDirOf, recordsIn } from "./gitmemo.ts";
import { EARLIER, INVOCATIONS } from "./invocations.ts";
import { mirrorDir, readRuns, readTests, testsFile } from "./mirror.ts";
import { providedVersions, putEvents, readTrunk, registerProviders } from "./item-history.ts";
import { checked, QuestionError } from "./fact-reports.ts";
import { CURRENT, FACT_TABLES, type Name } from "./fact-tables.ts";
import { waiting } from "./phase.ts";
import { kindOf } from "./source-reads.ts";
import { haystackDir, isPure } from "./state.ts";

export { FACT_TABLES };

export const SCHEMA = 14;
export const FILE = "facts.db";
const TABLES = `
create table blob_lines (blob text primary key, lines integer not null) without rowid;
create table source (path text primary key, bytes integer not null, head text not null, read_at text not null, stat text);
create table receipt (key text primary key, source text not null, run text, capability text, status text, revision text, runner text, origin text,
  at text, inputs text, duration_ms real, execution text, ending text, exit_code integer, digest text);
create table reading (key text primary key, source text not null, kind text, name text, at text, revision text, value real, holds integer, cached integer);
create table invocation (key text primary key, source text not null, at text, command text, flags text, answered text, ms real, code integer);
create table queue_event (key text primary key, source text not null, entry text, kind text, at text, by text, from_state text, to_state text, reason text);
create table landing (key text primary key, source text not null, at text, trunk text, status text, base text, head text, gate_runs integer, gate_passed integer, gate_ms real);
create table landing_change (landing text not null, source text not null, name text, item text, branch text, commits integer, status text);
create table landing_flake (landing text not null, source text not null, task text, file text, test text, load real, why text);
create table item_event (source text not null, item text, change text, from_state text, to_state text, at text, sha text, kind text, what text, subject text);
create table item_commit (source text not null, item text, sha text, at text, subject text, leads integer);
create table trunk_commit (source text not null, sha text, at text, subject text);
create table file_change (source text not null, sha text, at text, path text, added integer, removed integer);
create table number_event (source text not null, file text, name text, was real, value real, at text, sha text);
create table pin_event (source text not null, file text, capability text, was integer, pins integer, at text, sha text);
create table ci_run (key text primary key, source text not null, run integer, attempt integer, workflow text, path text, event text, branch text, sha text, conclusion text,
  at text, completed_at text, observed_at text, reports text);
create table ci_job (run text not null, source text not null, name text, conclusion text, started_at text, ms real, failed_steps text);
create table test_file (id integer primary key, run text not null, source text not null, report text, file text, ms real, timed text, failed integer, earlier integer);
create table ci_poll (key text primary key, source text not null, at text, workflow text, event text, asked integer, listed integer, added integer, reaches text, whole integer);
create table test_case (test_file integer not null, name text, status text, ms real);
create index ci_run_at on ci_run (path, at);
create index ci_job_run on ci_job (run);
create index test_file_file on test_file (file, run);
create index test_file_run on test_file (run);
create index test_case_file on test_case (test_file);
create index test_case_bad on test_case (status, test_file) where status = 'failed';
create index receipt_at on receipt (capability, at);
create index reading_at on reading (kind, name, at);
create index invocation_at on invocation (at);
create index queue_entry on queue_event (entry, at);
create index landing_item on landing_change (item);
create index item_at on item_event (item, at);
create index item_commit_item on item_commit (item, at);
create index item_commit_sha on item_commit (sha);
create index file_change_path on file_change (path, at);
create index file_change_sha on file_change (sha);
create index pin_event_at on pin_event (capability, at);
create index number_event_sha on number_event (sha);
create index number_event_name on number_event (name, at);
`;

/** A table's columns as the schema above writes them. */
export function columnsOf(table: string): string[] {
  const body = new RegExp(`create table ${table} \\(([\\s\\S]*?)\\);`).exec(TABLES)?.[1] ?? "";
  return body.split(",").map((c) => c.trim().split(/\s+/)[0]!);
}

const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" ? v : null);
const bit = (v: unknown) => (typeof v === "boolean" ? Number(v) : null);

interface Log {
  file: string;
  table: "receipt" | "reading" | "queue_event" | "invocation" | "ci_poll";
  columns: number;
  row(o: Record<string, any>): (string | number | null)[];
}

const receiptRow: Log["row"] = (o) => [
  str(o.run), str(o.capability), str(o.status), str(o.revision), str(o.runner), str(o.origin), str(o.finished_at), str(o.inputs),
  num(o.support?.duration_ms), str(o.support?.execution), str(o.support?.ending), num(o.support?.exit_code ?? o.digest?.exit_code), JSON.stringify(o.digest ?? {}),
];
const invocationRow: Log["row"] = (o) => [str(o.at), str(o.command), str(o.flags), str(o.answered), num(o.ms), num(o.code)];
/** The archive comes after receipts.ndjson: a line in both (a trim caught halfway) then belongs to the archive, which is never rewritten. */
const LOGS: Log[] = [
  { file: "receipts.ndjson", table: "receipt", columns: 13, row: receiptRow },
  { file: "receipts-archive.ndjson", table: "receipt", columns: 13, row: receiptRow },
  // Readings from before the rename are measures (measure.ts reads them so too).
  { file: "readings.ndjson", table: "reading", columns: 7, row: (o) => [o.kind === "metric" ? "measure" : str(o.kind), str(o.name), str(o.at), str(o.revision), num(o.value), bit(o.holds), bit(o.cached)] },
  { file: INVOCATIONS, table: "invocation", columns: 6, row: invocationRow },
  { file: EARLIER, table: "invocation", columns: 6, row: invocationRow },
  { file: "landing-queue.ndjson", table: "queue_event", columns: 7, row: (o) => [str(o.id), str(o.kind), str(o.at), str(o.by), str(o.from), o.kind === "entry" ? "queued" : str(o.to), str(o.reason)] },
  { file: join("mirror", "github", "polls.ndjson"), table: "ci_poll", columns: 8, row: (o) => [str(o.at), str(o.workflow), str(o.event), num(o.asked), num(o.listed), num(o.added), str(o.reaches), bit(o.whole)] },
];

const hash = (s: string | Uint8Array) => new Bun.CryptoHasher("sha1").update(s).digest("hex");

interface Cursor { bytes: number; head: string; stat: string | null }

/**
 * What a log holds past what was read of it, to its last whole line: a line still being written waits for the next refresh. A log that has not
 * been touched is not read. One that has is checked over all that was read of it, so that adding to the warehouse gives what rebuilding it
 * would, however the log was changed (NS-734); the logs are at most a few megabytes, and a start that matches says nothing of the rest.
 */
function tail(path: string, known?: Cursor): (Cursor & { reset: boolean; text: string }) | undefined {
  // Asked before the read: a write during it changes this, and the next refresh looks again.
  const s = statSync(path, { bigint: true });
  const stat = [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(" ");
  if (known?.stat === stat) return undefined;
  const all = readFileSync(path);
  const same = !!known && known.bytes <= all.length && hash(all.subarray(0, known.bytes)) === known.head;
  const bytes = all.lastIndexOf(10) + 1;
  return { reset: !!known && !same, text: all.toString("utf8", same ? known.bytes : 0, bytes), bytes, head: hash(all.subarray(0, bytes)), stat };
}

/** The tables of what happened, with nothing in them. */
export function makeTables(db: Database): void {
  for (const s of TABLES.split(";")) if (s.trim()) db.run(s);
}

export const warehousePath = (root: string): string | undefined => {
  const common = isPure() ? undefined : commonDirOf(root);
  return common && join(recordsIn(common, root), FILE);
};

function open(path: string): Database {
  const db = new Database(path, { create: true });
  try {
    db.run("pragma busy_timeout = 5000");
    db.transaction(() => {
      const v = (db.query("pragma user_version").get() as { user_version: number }).user_version;
      if (v === SCHEMA) return;
      // 12 kept git's offsets (NS-892): put right where it stands, since reading a long history again takes minutes.
      if (v === 12) for (const t of ["item_event", "item_commit", "trunk_commit", "file_change", "number_event", "pin_event"]) db.run(`update ${t} set at = strftime('%Y-%m-%dT%H:%M:%fZ', at) where at not like '%Z'`);
      // 13 counted the lines of every file (NS-935); now only code's are known, and half a count would read as a whole one.
      if (v === 12 || v === 13) {
        const uncounted = db.prepare("update file_change set added = null, removed = null where path = ?");
        for (const { path } of db.query("select distinct path from file_change").all() as { path: string }[]) if (!["code", "test"].includes(kindOf(path))) uncounted.run(path);
        return void db.run(`pragma user_version = ${SCHEMA}`);
      }
      for (const t of db.query("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").all() as { name: string }[]) db.run(`drop table "${t.name}"`);
      makeTables(db);
      db.run(`pragma user_version = ${SCHEMA}`);
    }).immediate();
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/** Opens it, and starts again from the sources when the file is not a database: it holds nothing they do not. */
function openOrRebuild(path: string): Database {
  try {
    return open(path);
  } catch (e) {
    if (!["SQLITE_NOTADB", "SQLITE_CORRUPT"].includes((e as { code?: string }).code ?? "")) throw e;
    for (const f of [path, `${path}-journal`]) rmSync(f, { force: true });
    return open(path);
  }
}

/** How many lines each blob has, as far as they were ever counted: a blob never changes, so every lane of the clone shares them. Undefined where hs keeps nothing. */
export function lineCounts(root: string): { known: Map<string, number>; found: Map<string, number>; keep(): void } | undefined {
  const path = warehousePath(root);
  if (!path || !existsSync(path)) return undefined;
  const at = <T>(f: (db: Database) => T): T => {
    const db = openOrRebuild(path);
    try {
      return f(db);
    } finally {
      db.close();
    }
  };
  const known = new Map(at((db) => db.query("select blob, lines from blob_lines").values()) as [string, number][]);
  const found = new Map<string, number>();
  const keep = () => {
    if (found.size) at((db) => db.transaction(() => { const put = db.prepare("insert or ignore into blob_lines values (?, ?)"); for (const f of found) put.run(...f); }).immediate());
  };
  return { known, found, keep };
}

let plans: Database | undefined;

/**
 * The tables a question reads, as SQLite itself compiles it over empty ones: a table's name in a string, a comment, an alias or a column is not
 * a table (NS-736, NS-709). The plan opens each table, or an index of it, by the page it starts on. A name SQLite does not know is its error.
 */
export function relationsOf(sql: string): { history: string[]; now: Name[] } {
  let said = relations.get(sql);
  if (!said) relations.set(sql, (said = compiled(sql)));
  return said;
}

/** One question is asked this four times as it is answered, and its tables are always the same (NS-974). */
const relations = new Map<string, ReturnType<typeof compiled>>();

function compiled(sql: string): { history: string[]; now: Name[] } {
  checked(sql);
  if (!plans) {
    plans = new Database(":memory:");
    makeTables(plans);
    for (const [t, columns] of Object.entries(CURRENT)) plans.run(`create temp table ${t} (${columns})`);
  }
  let steps: { opcode: string; p2: number; p3: number }[];
  try {
    steps = plans.query(`explain ${sql}`).all() as typeof steps;
  } catch (e) {
    throw new QuestionError((e as Error).message);
  }
  const at = (db: number, schema: string) => {
    const pages = new Set(steps.filter((s) => s.opcode === "OpenRead" && s.p3 === db).map((s) => s.p2));
    if (!pages.size) return [];
    const all = plans!.query(`select tbl_name, rootpage from ${schema} order by rowid`).all() as { tbl_name: string; rootpage: number }[];
    return [...new Set(all.filter((r) => pages.has(r.rootpage)).map((r) => r.tbl_name))];
  };
  return { history: at(0, "main.sqlite_master"), now: at(1, "temp.sqlite_master") as Name[] };
}

/** What each source of the warehouse is filled with, in one transaction. */
interface Filling {
  db: Database;
  /** How far each source had been read. */
  known: ReadonlyMap<string, Cursor>;
  now: string;
  keep(path: string, bytes: number, head: string, stat: string | null): void;
  forget(table: string, source: string): void;
}

/** This worktree's own logs, and the clone's shared ones; another worktree's join when hs facts runs there. */
function fillLogs({ db, known, keep, forget }: Filling, dirs: Set<string>, tables?: Set<string>): void {
  const work = [...dirs].flatMap((dir) => LOGS.filter((log) => !tables || tables.has(log.table)).map((log) => ({ log, file: join(dir, log.file) })));
  const gone = work.filter((w) => known.has(w.file) && !existsSync(w.file));
  const there = work.filter((w) => existsSync(w.file));
  const first = there.map((w) => ({ ...w, was: known.has(w.file), now: tail(w.file, known.get(w.file)) }));
  // A line can be in two logs, and is kept once: where one of them was rewritten or is gone, all that fill its table are read again.
  const again = new Set([...gone, ...first.filter((r) => r.now?.reset)].map((r) => r.log.table));
  for (const w of [...gone, ...first.filter((r) => r.was)]) if (again.has(w.log.table)) forget(w.log.table, w.file);
  for (const w of gone) db.run("delete from source where path = ?", [w.file]);
  for (const r of first) {
    const got = again.has(r.log.table) ? tail(r.file) : r.now;
    if (!got) continue;
    const put = db.prepare(`insert or replace into ${r.log.table} values (?, ?${", ?".repeat(r.log.columns)})`);
    for (const line of got.text.split("\n")) {
      if (!line) continue;
      let o: unknown;
      try {
        o = JSON.parse(line);
      } catch {
        continue; // the views that read these logs skip a broken line too
      }
      if (o && typeof o === "object") put.run(hash(line), r.file, ...r.log.row(o as Record<string, any>));
    }
    keep(r.file, got.bytes, got.head, got.stat);
  }
}

/** The landings' receipts, each a file written once. */
function fillLandings({ db, known, keep, forget }: Filling, landings: string): void {
  const landing = db.prepare("insert or replace into landing values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const flake = db.prepare("insert into landing_flake values (?, ?, ?, ?, ?, ?, ?)");
  const change = db.prepare("insert into landing_change values (?, ?, ?, ?, ?, ?, ?)");
  const receipts = new Set(existsSync(landings) ? readdirSync(landings) : []);
  for (const file of known.keys()) {
    if (dirname(file) !== landings || receipts.has(basename(file))) continue;
    for (const t of ["landing", "landing_change", "landing_flake"]) forget(t, file);
    db.run("delete from source where path = ?", [file]);
  }
  for (const name of receipts) {
    const file = join(landings, name);
    if (!name.endsWith(".json") || known.has(file)) continue; // a landing's receipt is written once
    let l: Record<string, any>;
    try {
      l = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue; // still being written: the next refresh takes it
    }
    const id = str(l.id) ?? basename(name, ".json");
    const ms = Array.isArray(l.timing?.gateMs) ? l.timing.gateMs.reduce((n: number, x: number) => n + x, 0) : null;
    landing.run(id, file, str(l.at), str(l.trunk), str(l.status), str(l.from), str(l.head), num(l.gateRuns), bit(l.gate?.passed), ms);
    for (const c of Array.isArray(l.changes) ? l.changes : []) change.run(id, file, str(c.name), str(c.item), str(c.branch), num(c.commits), str(c.status));
    for (const f of Array.isArray(l.flakes) ? l.flakes : []) flake.run(id, file, str(f.task), str(f.file), str(f.test), num(f.load), str(f.why));
    keep(file, 0, "", null);
  }
}

/** The mirror of CI: a run attempt is recorded once, and its test results are in a file of their own. */
function fillRuns({ db }: Filling, mirror: string): void {
  const have = new Map((db.query("select key, observed_at, reports from ci_run").all() as { key: string; observed_at: string; reports: string }[]).map((r) => [r.key, r]));
  const testsAt = join(mirror, "tests");
  const onDisk = new Set(existsSync(testsAt) ? readdirSync(testsAt) : []);
  const runRow = db.prepare("insert into ci_run values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const jobRow = db.prepare("insert into ci_job values (?, ?, ?, ?, ?, ?, ?)");
  const fileRow = db.prepare("insert into test_file (run, source, report, file, ms, timed, failed, earlier) values (?, ?, ?, ?, ?, ?, ?, ?)");
  const caseRow = db.prepare("insert into test_case values (?, ?, ?, ?)");
  const log = join(mirror, "runs.ndjson");
  const holds = (r: { reports: string }) => r.reports === "kept" || r.reports === "log";
  for (const [key, r] of readRuns(mirror)) {
    const tests = testsFile(mirror, r);
    const was = have.get(key);
    // Its results are a file of their own: one that went, came back or could not be read is taken again, as a rebuild would take it.
    if (was?.observed_at === r.observed_at && was.reports === (holds(r) && !onDisk.has(basename(tests)) ? "lost" : r.reports)) continue;
    if (was) for (const s of ["delete from test_case where test_file in (select id from test_file where run = ?)", "delete from test_file where run = ?", "delete from ci_job where run = ?", "delete from ci_run where key = ?"]) db.run(s, [key]);
    let results: ReturnType<typeof readTests> = [];
    let reports: string = r.reports;
    if (onDisk.has(basename(tests))) {
      try {
        results = readTests(tests);
      } catch {
        reports = "unreadable";
      }
    } else if (holds(r)) reports = "lost"; // the mirror's file was deleted
    runRow.run(key, log, r.id, r.attempt, r.workflow, r.path, r.event, r.branch, r.sha, r.conclusion, r.created_at, r.completed_at, r.observed_at, reports);
    for (const j of r.jobs) jobRow.run(key, log, j.name, j.conclusion, j.started_at, j.started_at && j.completed_at ? Date.parse(j.completed_at) - Date.parse(j.started_at) : null, JSON.stringify(j.failed_steps));
    for (const t of results) {
      const id = fileRow.run(key, tests, t.report, t.file, t.ms, t.timed ?? null, t.cases.filter((c) => c.status === "failed").length, Number(t.earlier ?? false)).lastInsertRowid;
      for (const c of t.cases) caseRow.run(id, c.name, c.status, c.ms);
    }
  }
}

/** A provider's versions are replaced whole when the last one moves; what git holds of the register is read with the trunk, and added to. */
function fillProvided({ db, known, keep, forget }: Filling, root: string, register: HaystackConfig["register"]): void {
  for (const name of registerProviders(register)) {
    const source = `provider:${name}`;
    const kept = providedVersions(root, name);
    const head = hash(JSON.stringify(["there", register, kept.length, kept[0]?.sha, kept.at(-1)?.sha]));
    if (known.get(source)?.head === head) continue;
    forget("item_event", source);
    putEvents(db, source, kept, true);
    keep(source, 0, head, null);
  }
}

/**
 * The warehouse brought up to date with this clone's stores and the register's history. The caller closes it. Who names the tables it will read waits for no log
 * that fills others: every command adds a line to one of them, and a log that was added to is read whole (NS-1078).
 */
export async function warehouse(root: string, config?: Pick<HaystackConfig, "register" | "ratchet" | "facts">, tables?: Set<string>): Promise<Database | undefined> {
  const path = warehousePath(root);
  const own = haystackDir(root);
  if (!path || !own) return undefined;
  const shared = join(path, "..");
  mkdirSync(shared, { recursive: true });
  const db = openOrRebuild(path);
  try {
    // What git holds is read before the file is locked, so another command may add the same commits first: then they are read again, from where it
    // got to (NS-742). After five times the trunk stays as the others left it: they are busy bringing it up to date.
    const reached = () => db.query("select path, head from source where path glob 'git:*' order by path").all() as { path: string; head: string }[];
    let from = reached();
    const read = () => readTrunk(root, config as HaystackConfig, new Map(from.map((s) => [s.path, s])));
    let trunk = config && (await (from.length ? read() : waiting("reading this repository's history for the first time; what it finds is kept", read)));
    const bring = db.transaction((last: boolean): boolean => {
      if (trunk && JSON.stringify(reached()) !== JSON.stringify(from)) {
        if (!last) return false;
        trunk = undefined;
      }
      const now = new Date().toISOString();
      const known = new Map((db.query("select path, bytes, head, stat from source").all() as (Cursor & { path: string })[]).map((s) => [s.path, s]));
      const keep = db.prepare("insert or replace into source values (?, ?, ?, ?, ?)");
      const f: Filling = { db, known, now, keep: (path, bytes, head, stat) => void keep.run(path, bytes, head, now, stat), forget: (table, source) => void db.run(`delete from ${table} where source = ?`, [source]) };
      fillLogs(f, new Set([shared, own]), tables);
      fillLandings(f, join(commonDirOf(root)!, "haystack", "landings")); // of the whole clone
      fillRuns(f, mirrorDir(root)!);
      fillProvided(f, root, config?.register);
      trunk?.(db, now);
      return true;
    });
    for (let left = 5; !bring.immediate(left === 0); left--) {
      from = reached();
      trunk = await read();
    }
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export interface TableState {
  table: string;
  rows: number;
  columns: string[];
  /** The oldest and newest time a row carries, or null when it holds none. */
  from: string | null;
  to: string | null;
}

/** Where a table's times are, when its own rows carry none. */
const AT: Partial<Record<(typeof FACT_TABLES)[number], string>> = {
  landing_change: "landing_change c join landing l on l.key = c.landing",
  landing_flake: "landing_flake f join landing l on l.key = f.landing",
  ci_job: "ci_job j join ci_run r on r.key = j.run",
  test_file: "test_file f join ci_run r on r.key = f.run",
  test_case: "test_case c join test_file f on f.id = c.test_file join ci_run r on r.key = f.run",
};

export function tables(db: Database): TableState[] {
  return FACT_TABLES.map((table) => {
    const from = AT[table] ?? table;
    const columns = (db.query(`select name from pragma_table_info(?)`).all(table) as { name: string }[]).map((c) => c.name).filter((c) => c !== "source");
    return { table, columns, ...(db.query(`select count(*) rows, min(at) "from", max(at) "to" from ${from}`).get() as Omit<TableState, "table" | "columns">) };
  });
}
