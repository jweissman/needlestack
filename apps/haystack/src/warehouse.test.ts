// NS-658: the warehouse is a projection of the logs, the landings and the register's history: brought up to date by what
// was appended, right after a trim or a rewrite, rebuilt when lost, and never opened by an everyday read.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { inventory } from "./state.ts";
import { FACT_TABLES, SCHEMA, tables, warehouse, warehousePath } from "./warehouse.ts";

const HS = new URL("./cli.ts", import.meta.url).pathname;
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

let root: string;
let state: string;
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (r.exitCode) throw new Error(r.stderr.toString());
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-warehouse-"));
  made.push(root);
  git("init", "-q", "-b", "main");
  state = join(root, ".git", "haystack");
  mkdirSync(join(state, "landings"), { recursive: true });
});

const receipt = (n: number) => `${JSON.stringify({ run: `r${n}`, capability: "repo:test", status: n % 2 ? "passed" : "failed", revision: "abc", runner: "local:t", finished_at: `2026-12-01T00:00:${String(n % 60).padStart(2, "0")}.000Z`, digest: { exit_code: n % 2 ? 0 : 1 }, support: { duration_ms: n, execution: "ran", ending: "passed" } })}\n`;
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => receipt(a + i)).join("");
const log = (name: string) => join(state, name);

async function rows<T = any>(sql: string, register?: { sources: string[] }): Promise<T[]> {
  const db = (await warehouse(root, { register }))!;
  try {
    return db.query(sql).all() as T[];
  } finally {
    db.close();
  }
}
const runs = async () => (await rows<{ run: string }>("select run from receipt order by cast(substr(run, 2) as integer)")).map((r) => r.run);

test("a log's new lines are added once, and a line still being written waits for its end", async () => {
  const [half, rest] = [receipt(2).slice(0, 40), receipt(2).slice(40)];
  writeFileSync(log("receipts.ndjson"), receipt(1) + half);
  expect(await runs()).toEqual(["r1"]);
  appendFileSync(log("receipts.ndjson"), rest + receipt(3));
  expect(await runs()).toEqual(["r1", "r2", "r3"]);
  expect(await runs()).toEqual(["r1", "r2", "r3"]);
  expect(await rows("select status, duration_ms, exit_code, ending from receipt where run = 'r2'")).toEqual([{ status: "failed", duration_ms: 2, exit_code: 1, ending: "passed" }]);
});

test("a trim that moves old receipts to the archive loses none and repeats none, even seen halfway", async () => {
  writeFileSync(log("receipts.ndjson"), range(0, 6));
  expect(await runs()).toHaveLength(6);
  appendFileSync(log("receipts-archive.ndjson"), range(0, 4));
  expect(await runs()).toHaveLength(6); // the archive is written, the log not yet cut
  writeFileSync(log("receipts.ndjson"), range(4, 7));
  expect(await runs()).toEqual(["r0", "r1", "r2", "r3", "r4", "r5", "r6"]);
});

test("the ledger archives what it trims", async () => {
  const { record } = await import("./ledger.ts");
  writeFileSync(log("receipts.ndjson"), range(0, 520));
  const random = Math.random;
  Math.random = () => 0;
  try {
    record(root, { run: "r999", capability: { name: "verify", version: "1" }, status: "passed", revision: "abc", runner: "local:t", started_at: "2026-12-02T00:00:00.000Z", finished_at: "2026-12-02T00:00:01.000Z", outputs: {} } as any);
  } finally {
    Math.random = random;
  }
  expect(readFileSync(log("receipts.ndjson"), "utf8").trim().split("\n")).toHaveLength(500);
  expect(readFileSync(log("receipts-archive.ndjson"), "utf8")).toBe(range(0, 21));
  expect(await runs()).toHaveLength(521);
});

test("a rewritten log replaces its rows; a broken line and a number are passed over", async () => {
  writeFileSync(log("readings.ndjson"), '{"kind":"metric","name":"lines","at":"2026-12-01T00:00:00Z","revision":"a","value":3,"cached":false}\n');
  expect(await rows("select kind, value, cached from reading")).toEqual([{ kind: "measure", value: 3, cached: 0 }]);
  writeFileSync(log("readings.ndjson"), 'not json\n7\n{"kind":"pin","name":"bun","at":"2026-12-02T00:00:00Z","revision":"b","holds":true,"cached":true}\n');
  expect(await rows("select kind, name, holds from reading")).toEqual([{ kind: "pin", name: "bun", holds: 1 }]);
});

/** Every table's rows as they read, whatever order they came in; a run's results by the run, since their own numbers are only for joining. */
async function everything(): Promise<Record<string, string[]>> {
  const db = (await warehouse(root))!;
  try {
    const of = (sql: string) => db.query(sql).all().map((r) => JSON.stringify(r)).sort();
    return { ...Object.fromEntries(FACT_TABLES.filter((t) => !t.startsWith("test_")).map((t) => [t, of(`select * from ${t}`)])), tests: of("select f.run, f.report, f.file, f.ms, f.failed, c.name, c.status, c.ms case_ms from test_file f left join test_case c on c.test_file = f.id") };
  } finally {
    db.close();
  }
}

test("bringing it up to date gives what rebuilding it gives, however a source was changed (NS-734)", async () => {
  // The first line is longer than any prefix worth comparing, so only a look at all of it tells the two readings apart.
  const readings = (v: number) => `${JSON.stringify({ kind: "ratchet", name: "x".repeat(400), at: "2026-12-01T00:00:00Z", revision: "a", value: 0 })}\n${JSON.stringify({ kind: "ratchet", name: "target", at: "2026-12-01T00:00:01Z", revision: "a", value: v })}\n`;
  const file = log("readings.ndjson");
  const swap = (path: string, text: string) => (writeFileSync(`${path}.new`, text), renameSync(`${path}.new`, path));
  const land = (n: number) => writeFileSync(join(state, "landings", `land-${n}.json`), JSON.stringify({ id: `land-${n}`, at: "2026-12-03T00:00:00Z", status: "landed", changes: [{ name: "a", item: "X-1", commits: 1 }], flakes: [{ file: "a.test.ts", test: "t" }] }));
  const mirror = join(state, "mirror", "github");
  mkdirSync(join(mirror, "tests"), { recursive: true });
  const observed = (at: string, status: string) => {
    writeFileSync(join(mirror, "tests", "1-1.json.gz"), gzipSync(JSON.stringify([{ report: "j", file: "a.test.ts", ms: 1, cases: [{ name: "t", status, ms: 1 }] }])));
    appendFileSync(join(mirror, "runs.ndjson"), `${JSON.stringify({ id: 1, attempt: 1, workflow: "n", path: "n.yml", event: "schedule", branch: "main", sha: "1", conclusion: "failure", created_at: at, started_at: null, completed_at: at, observed_at: at, reports: "kept", jobs: [{ id: 1, name: "j", conclusion: "failure", failed_steps: [] }] })}\n`);
  };
  const target = async () => (await rows("select value from reading where name = 'target'"))[0]?.value;
  const steps: [string, () => void, unknown?][] = [
    ["first written", () => writeFileSync(file, readings(1)), 1],
    ["replaced by one as long, with the same start", () => swap(file, readings(2)), 2],
    ["written over in place, as long, its time put back", () => {
      const { atime, mtime } = statSync(file);
      writeFileSync(file, readings(3));
      utimesSync(file, atime, mtime);
    }, 3],
    ["added to", () => appendFileSync(file, `${JSON.stringify({ kind: "ratchet", name: "more", at: "2026-12-02T00:00:00Z", value: 1 })}\n`), 3],
    ["a replacement caught halfway", () => writeFileSync(file, readings(4).slice(0, -20)), undefined],
    ["and finished", () => writeFileSync(file, readings(4)), 4],
    ["cut short", () => writeFileSync(file, readings(4).split("\n")[0] + "\n"), undefined],
    ["deleted", () => rmSync(file), undefined],
    ["a line in the log and in the archive", () => (writeFileSync(log("receipts.ndjson"), range(0, 6)), writeFileSync(log("receipts-archive.ndjson"), range(0, 4)))],
    ["the archive deleted", () => rmSync(log("receipts-archive.ndjson"))],
    ["invocations moved aside", () => writeFileSync(log("invocations.ndjson"), '{"at":"2026-12-01T00:00:00Z","command":"next"}\n')],
    ["and begun again", () => (renameSync(log("invocations.ndjson"), log("invocations-earlier.ndjson")), writeFileSync(log("invocations.ndjson"), '{"at":"2026-12-02T00:00:00Z","command":"stats"}\n'))],
    ["two landings", () => (land(1), land(2))],
    ["one deleted", () => rmSync(join(state, "landings", "land-1.json"))],
    ["a CI run", () => observed("2026-12-04T00:00:00Z", "failed")],
    ["observed again", () => observed("2026-12-05T00:00:00Z", "passed")],
  ];
  for (const [what, change, value] of steps) {
    change();
    const kept = await everything();
    if (steps.findIndex((s) => s[0] === what) < 8) expect([what, await target()]).toEqual([what, value]);
    // Put aside, not lost: the next step goes on from the file that was brought here step by step.
    const [path, aside] = [warehousePath(root)!, join(root, "aside.db")];
    renameSync(path, aside);
    const rebuilt = await everything();
    renameSync(aside, path);
    expect({ what, ...kept }).toEqual({ what, ...rebuilt });
  }
  const last = await everything();
  expect([last.receipt!.length, last.invocation!.length, last.landing!.length, last.landing_flake!.length, last.tests!.length]).toEqual([6, 2, 1, 1, 1]);
  expect(last.tests![0]).toContain('"passed"');
});

test("commands that bring it up to date at once add each commit once (NS-742)", async () => {
  const config = { register: { sources: ["register.md"] }, atlas: { source: "atlas.md" } } as never;
  const write = (n: number) => {
    writeFileSync(join(root, "register.md"), `| id | what | kind | state |\n| --- | --- | --- | --- |\n${Array.from({ length: n }, (_, i) => `| X-${i + 1} | a thing | defect | open |`).join("\n")}\n`);
    writeFileSync(join(root, "atlas.md"), `# Atlas\n\n## I. House\n\n- \`lamp\` The lamp\n${Array.from({ length: n }, (_, i) => `  - pin: it lights ${i} → a.test.ts › \`lights ${i}\`\n`).join("")}`);
    git("add", "-A");
    git("commit", "-qm", `X-${n}: filed`);
  };
  const { forget } = await import("./gitmemo.ts");
  for (const n of [1, 2]) {
    write(n);
    forget(root, "");
    for (const db of await Promise.all([1, 2, 3].map(() => warehouse(root, config)))) {
      expect(["trunk_commit", "item_commit", "item_event", "pin_event", "file_change"].map((t) => (db!.query(`select count(*) n from ${t}`).get() as { n: number }).n)).toEqual([n, n, n, n, 2 * n]);
      db!.close();
    }
  }
});

test("landings join to the items they carried, and the queue's steps are kept", async () => {
  writeFileSync(join(state, "landings", "land-1.json"), JSON.stringify({ id: "land-1", at: "2026-12-03T00:00:00Z", trunk: "main", status: "landed", gateRuns: 2, gate: { passed: true }, timing: { gateMs: [10, 5] }, changes: [{ name: "a", item: "X-1", commits: 1, status: "stacked" }, { name: "b", commits: 2, status: "stacked" }] }));
  writeFileSync(join(state, "landings", "land-2.json"), "{ half");
  writeFileSync(log("landing-queue.ndjson"), '{"kind":"entry","id":"Q-1","at":"2026-12-03T00:00:00Z","by":"t"}\n{"kind":"transition","id":"Q-1","at":"2026-12-03T00:01:00Z","by":"t","from":"queued","to":"landed"}\n');
  const joined = "select l.status, l.gate_ms, c.item from landing l join landing_change c on c.landing = l.key where c.item = 'X-1'";
  expect(await rows(joined)).toEqual([{ status: "landed", gate_ms: 15, item: "X-1" }]);
  expect(await rows("select count(*) n from landing_change")).toEqual([{ n: 2 }]);
  expect(await rows("select to_state from queue_event order by at")).toEqual([{ to_state: "queued" }, { to_state: "landed" }]);
});

test("the register's committed history is in it, and follows new commits; an uncommitted edit is not history", async () => {
  const register = { sources: ["register.md"] };
  const write = (s: string) => writeFileSync(join(root, "register.md"), `| id | what | kind | state |\n| --- | --- | --- | --- |\n| X-1 | a thing | defect | ${s} |\n`);
  const events = () => rows("select item, change, from_state, to_state from item_event order by at, rowid", register);
  write("open");
  git("add", "-A");
  git("commit", "-qm", "X-1 filed");
  expect(await events()).toEqual([{ item: "X-1", change: "created", from_state: null, to_state: "open" }]);
  write("closed");
  const { forget } = await import("./gitmemo.ts");
  forget(root, "");
  expect(await events()).toHaveLength(1);
  git("commit", "-qam", "X-1 closed");
  forget(root, "");
  expect((await events()).at(-1)).toEqual({ item: "X-1", change: "state", from_state: "open", to_state: "closed" });
});

test("NS-688: the register's whole history is in it, however many commits, and a new commit is added without reading the old again", async () => {
  const register = { sources: ["register.md"] };
  const text = (k: number) => `| id | what | kind | state |\n| --- | --- | --- | --- |\n| X-1 | a thing | defect | open |\n| Y-${k} | another | defect | open |\n`;
  const commit = (k: number, from = "") => `commit refs/heads/main\ncommitter t <t@t> ${1_700_000_000 + k} +0000\ndata 1\nc${from}\nM 100644 inline register.md\ndata ${text(k).length}\n${text(k)}\n`;
  git("symbolic-ref", "HEAD", "refs/heads/main");
  const load = (stream: string) => expect(Bun.spawnSync(["git", "fast-import", "--quiet", "--force"], { cwd: root, stdin: Buffer.from(stream) }).exitCode).toBe(0);
  load(Array.from({ length: 230 }, (_, k) => commit(k)).join(""));
  const filed = () => rows("select count(*) n, strftime('%s', min(at)) first, sum(item = 'X-1') x from item_event where change = 'created'", register);
  expect(await filed()).toEqual([{ n: 231, first: "1700000000", x: 1 }]);
  load(commit(230, "\nfrom refs/heads/main^0"));
  const { forget } = await import("./gitmemo.ts");
  forget(root, "");
  expect(await filed()).toEqual([{ n: 232, first: "1700000000", x: 1 }]);
  // A history that was rewritten is read again, whole.
  load(commit(0).replace("commit refs/heads/main\n", "reset refs/heads/main\n\ncommit refs/heads/main\n"));
  forget(root, "");
  expect(await filed()).toEqual([{ n: 2, first: "1700000000", x: 1 }]);
});

test("a commit's time is kept in UTC in every table, so that it compares as text with the times hs writes; one kept with git's offset is put right where it stands (NS-892)", async () => {
  writeFileSync(join(root, "r.md"), "| id | what | kind | state |\n| --- | --- | --- | --- |\n| X-1 | a thing | defect | open |\n");
  writeFileSync(join(root, "a.md"), "# A\n\n## House\n\n- `lamp` Lamp\n  - pin: it lights → lamp.test.ts › it lights\n");
  writeFileSync(join(root, "n.json"), '{"value": 3}');
  git("add", "-A");
  const west = "2026-12-03T23:30:00-05:00";
  Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "X-1 filed"], { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: west, GIT_COMMITTER_DATE: west } });
  const config = { register: { sources: ["r.md"] }, atlas: { source: "a.md" }, facts: { numbers: ["n.json"] } };
  const from = ["item_event", "item_commit", "trunk_commit", "file_change", "number_event", "pin_event"];
  const times = async () => {
    const db = (await warehouse(root, config))!;
    try {
      return Object.fromEntries(from.map((t) => [t, (db.query(`select distinct at from ${t}`).all() as { at: string }[]).map((r) => r.at)]));
    } finally {
      db.close();
    }
  };
  const right = Object.fromEntries(from.map((t) => [t, ["2026-12-04T04:30:00.000Z"]]));
  expect(await times()).toEqual(right);

  const old = new Database(warehousePath(root)!);
  for (const t of from) old.run(`update ${t} set at = '${west}'`);
  old.run("update trunk_commit set subject = 'not read again'");
  old.run("pragma user_version = 12");
  old.close();
  expect(await times()).toEqual(right);
  expect(await rows("select subject from trunk_commit")).toEqual([{ subject: "not read again" }]);
});

test("NS-935: every changed file is named and the lines of code alone are counted; an older database is put right without reading again", async () => {
  for (const [name, text] of [["lamp.ts", "a\nb\n"], ["lamp.TEST.ts", "a\n"], ["notes.md", "a\n"], ["big.json", "{}\n"]] as const) writeFileSync(join(root, name), text);
  git("add", "-A");
  git("commit", "-qm", "X-1 lamp");
  const changed = () => rows("select path, added, removed from file_change order by path");
  const right = [{ path: "big.json", added: null, removed: null }, { path: "lamp.TEST.ts", added: 1, removed: 0 }, { path: "lamp.ts", added: 2, removed: 0 }, { path: "notes.md", added: null, removed: null }];
  expect(await changed()).toEqual(right);

  const old = new Database(warehousePath(root)!);
  old.run("update file_change set added = 7, removed = 0 where path in ('notes.md', 'big.json')");
  old.run("update trunk_commit set subject = 'not read again'");
  old.run("pragma user_version = 13");
  old.close();
  expect(await changed()).toEqual(right);
  expect(await rows("select subject from trunk_commit")).toEqual([{ subject: "not read again" }]);
});

test("NS-935: a first read says that it is reading, once, and only to someone who watches", () => {
  writeFileSync(join(root, "lamp.ts"), "a\n");
  git("add", "-A");
  git("commit", "-qm", "lamp");
  const said = (env: Record<string, string>) => Bun.spawnSync([process.execPath, HS, "--root", root, "facts", "trunk_commit"], { cwd: root, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" }).stderr.toString();
  const reading = "reading this repository's history for the first time";
  expect(said({ HS_PHASES: "" })).not.toContain(reading);
  rmSync(warehousePath(root)!);
  expect(said({ HS_PHASES: "all" })).toContain(reading);
  expect(said({ HS_PHASES: "all" })).not.toContain(reading);
});

test("deleted, damaged or written by another schema, it is rebuilt from its sources", async () => {
  writeFileSync(log("receipts.ndjson"), range(0, 3));
  const path = warehousePath(root)!;
  for (const harm of [() => {}, () => rmSync(path), () => writeFileSync(path, "this is not a database, at all".repeat(50)), () => {
    const db = new Database(path);
    db.run("drop table receipt");
    db.run(`pragma user_version = ${SCHEMA + 1}`);
    db.close();
  }]) {
    harm();
    expect(await runs()).toEqual(["r0", "r1", "r2"]);
  }
  expect(inventory(root).undeclared).toEqual([]);
});

test("hs facts lists every table; everyday reads never make or open the warehouse", async () => {
  writeFileSync(join(root, "register.md"), "| id | what | kind | state |\n| --- | --- | --- | --- |\n| X-1 | a thing | defect | open |\n");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
  git("add", "-A");
  git("commit", "-qm", "start");
  const hs = (...a: string[]) => Bun.spawnSync([process.execPath, HS, "--root", root, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  for (const words of [[], ["next"], ["register"], ["stats"], ["landing"]]) expect(hs(...words).exitCode).toBe(0);
  expect(existsSync(warehousePath(root)!)).toBe(false);
  const out = JSON.parse(hs("facts", "--json").stdout.toString());
  expect(out.tables.map((t: { table: string }) => t.table)).toEqual([...FACT_TABLES]);
  expect(out.tables.find((t: { table: string }) => t.table === "item_event").rows).toBe(1);
  expect(existsSync(warehousePath(root)!)).toBe(true);
  // SQLite's doors are the warehouse, which only hs facts opens, when it runs, the module texts of hs proofs and what they are made of, and the spy a test preloads to see what is asked.
  const src = new URL(".", import.meta.url).pathname;
  const uses = (what: RegExp) => [...new Bun.Glob("**/*.ts").scanSync(src)].filter((f) => !f.endsWith(".test.ts") && what.test(readFileSync(join(src, f), "utf8"))).sort();
  expect(uses(/^import (?!type\b).*from "bun:sqlite"/m)).toEqual(["ask-spy.preload.ts", "fact-reports.ts", "proof-shapes.ts", "proof-texts.ts", "warehouse.ts"]);
  expect(uses(/\/proof-(texts|shapes)\.ts"/)).toEqual(["proofs.ts"]);
  expect(uses(/^(?!import type\b).*\/proofs\.ts"/m)).toEqual(["at-base.ts", "commands/core/check.ts", "commands/core/proofs.ts", "commands/index.gen.ts", "current.ts", "pins.ts", "proofs-due.ts", "providercheck.ts"]); // pins.ts: whether a claim is proved is read from what its spec read (NS-890); at-base.ts: only hs check --changed asks it (NS-1032)
  // missions.ts puts one question to tables it makes in memory from git's history (NS-756): it never opens the warehouse on disk.
  expect(uses(/warehouse\.ts"/)).toEqual(["asking.ts", "commands/core/facts.ts", "commands/plumbing/db.ts", "current.ts", "missions.ts"]);
  expect(uses(/\/fact-reports\.ts"/)).toEqual(["asking.ts", "commands/core/facts.ts", "commands/core/repo.ts", "missions.ts", "warehouse.ts"]);
  expect(uses(/\/current\.ts"/)).toEqual(["asking.ts"]);
  // A command that shows a fact asks there, when it runs; bare hs and hs stats ask nothing: a section or --json does. kit.ts asks only once a named test failed (NS-942).
  expect(uses(/\/asking\.ts"/)).toEqual(["assess.ts", "commands/core/_facet.ts", "commands/core/facts.ts", "commands/core/repo.ts", "commands/core/stats.ts", "commands/kit.ts", "commands/people/_things.ts", "commands/people/readiness.ts", "commands/plumbing/explain.ts", "commands/plumbing/state.ts", "commands/workflow/_sprint.ts", "context.ts", "news.ts", "readiness.ts", "trunk-changes.ts"]);
  expect(readFileSync(join(src, "commands/core/facts.ts"), "utf8")).not.toMatch(/^import .*(warehouse|fact-reports|current|asking)\.ts"/m);
  const db = (await warehouse(root))!;
  expect(tables(db)).toHaveLength(FACT_TABLES.length);
  db.close();
});
