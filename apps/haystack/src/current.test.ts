// NS-669: a question can name what is so now, filled from this checkout's own files for that question only.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { gzipSync } from "node:zlib";
import { context } from "./commands/kit.ts";
import { current } from "./current.ts";
import { ask, REPORTS } from "./fact-reports.ts";
import { sealed } from "./observation.ts";
import { FILE as PROOFS, run, VERSION } from "./proofs.ts";
import { relationsOf, tables, warehouse, warehousePath } from "./warehouse.ts";

let root = "";
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdin: "ignore" }).stdout.toString();
const question = async (sql: string, params = {}) => {
  const now = await current(await context(root), sql);
  return { rows: ask(warehousePath(root)!, sql, params, now.fill).rows, notes: now.notes };
};
const report = (name: string, params = {}) => question(REPORTS[name]!.sql, { ...REPORTS[name]!.params, ...params });
const T = 'import { expect, test } from "bun:test";\n';
const REGISTER = "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| A-1 | the lamp flickers | defect | open | P1 | lamp |\n| A-2 | done already | defect | closed | P1 | lamp |\n| A-3 | wind it | requirement | held | P2 | clock |\n";

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-current-")));
  git("init", "-q", "-b", "main");
  put("r.md", REGISTER);
  put("atlas.md", "# Atlas\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → lamp.test.ts › `lights`\n- `clock` The clock\n  - pin: it ticks → clock.test.ts › `ticks`\n  - pin: it chimes → chime.test.ts › `chimes`\n");
  put(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "atlas.md"\n\n[ratchet.lines]\ncommand = "exit 9"\nbaseline = "lines.json"\n');
  put("lines.json", '{"value": 5}');
  put("src/lamp.ts", "export const on = true;");
  put("faces/one", "");
  put("lamp.test.ts", `${T}import { on } from "./src/lamp"; test("lights", () => expect(on).toBe(true));`);
  put("clock.test.ts", `${T}import { readdirSync } from "node:fs"; test("ticks", () => expect(readdirSync("faces").length).toBe(1));`);
  put("chime.test.ts", `${T}test("chimes", () => {});`);
  git("add", "-A");
  git("commit", "-qm", "one");
  const at = "2026-12-01T08:00:00Z";
  for (const n of [1, 2]) {
    put(`.git/haystack/mirror/github/tests/${n}-1.json.gz`, "");
    writeFileSync(join(root, `.git/haystack/mirror/github/tests/${n}-1.json.gz`), gzipSync(JSON.stringify([{ report: "j", file: "lamp.test.ts", ms: 1, cases: [{ name: "lights", status: "failed", ms: 1 }] }])));
    appendFileSync(join(root, ".git/haystack/mirror/github/runs.ndjson"), `${JSON.stringify({ id: n, attempt: 1, workflow: "nightly", path: ".github/workflows/nightly.yml", event: "schedule", branch: "main", sha: `${n}`, conclusion: "failure", created_at: at, started_at: null, completed_at: at, observed_at: at, reports: "kept", jobs: [] })}\n`);
  }
  await Bun.sleep(5);
  await run(root, ["lamp.test.ts", "clock.test.ts"], "r1");
  (await warehouse(root))!.close();
}, 30_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a changed file names the specs that read it, or looked through its directory, and the pins they prove", async () => {
  expect((await report("at-stake")).rows).toEqual([]);
  put("src/lamp.ts", "export const on = false;");
  put("faces/two", "");
  const { rows, notes } = await report("at-stake");
  expect(rows).toEqual([
    { spec: "clock.test.ts", state: "must run", capability: "clock", claim: "it ticks", because: "faces/two", files: 1, why: null },
    { spec: "lamp.test.ts", state: "must run", capability: "lamp", claim: "it lights", because: "src/lamp.ts", files: 1, why: null },
  ]);
  // One pinned spec was never recorded: the answer says it cannot speak for it.
  expect(notes[1]).toStartWith("1 of 3 pinned specs have no whole record");
  // The names in a directory are what its reader saw: an edit inside it is not at stake there.
  put("faces/two", "");
  unlinkSync(join(root, "faces/two"));
  put("faces/one", "edited");
  git("checkout", "-q", "src/lamp.ts");
  expect((await report("at-stake")).rows).toEqual([]);
  git("checkout", "-q", ".");
});

test("changed is what differs from the trunk, committed or not, by path whatever its name", async () => {
  git("checkout", "-qb", "lane");
  put("src/née two.ts", "1");
  git("add", "-A");
  git("commit", "-qm", "two");
  renameSync(join(root, "faces/one"), join(root, "faces/three"));
  git("add", "-A");
  put("src/lamp.ts", "export const on = true; //");
  put("new.txt", "");
  expect((await question("select path, how from changed order by path")).rows).toEqual([
    { path: "faces/one", how: "D" },
    { path: "faces/three", how: "A" },
    { path: "new.txt", how: "A" },
    { path: "src/lamp.ts", how: "M" },
    { path: "src/née two.ts", how: "A" },
  ]);
  git("reset", "-q", "--hard", "main");
  unlinkSync(join(root, "new.txt"));
  git("checkout", "-q", "main");
  expect((await question("select * from changed")).rows).toEqual([]);
});

test("a capability is answered whole, and a pin that fails in CI comes with its capability's unclosed items", async () => {
  expect((await report("capability", { id: "lamp" })).rows).toEqual([
    { is_a: "capability", id: "lamp", state: null, says: "The lamp (House / Rooms)" },
    { is_a: "defect", id: "A-1", state: "P1 open", says: "the lamp flickers" },
    { is_a: "pin", id: "lamp/it-lights", state: "proved", says: "it lights → lamp.test.ts" },
  ]);
  expect((await report("failing-pins")).rows).toEqual([{ pin: "lamp/it-lights", spec: "lamp.test.ts", failed_runs: 2, last_failed: "2026-12-01", items: "A-1" }]);
});

test("the answer is this checkout's as it is now; nothing of it is kept, written or run", async () => {
  const open = "select count(*) n from item where state = 'open'";
  expect((await question(open)).rows).toEqual([{ n: 1 }]);
  put("r.md", REGISTER.replace("| closed |", "| open |"));
  expect((await question(open)).rows).toEqual([{ n: 2 }]);
  git("checkout", "-q", "r.md");
  // A ratchet nobody has read is an error with its reason: asking runs no measure.
  expect((await question("select name, status, detail from ratchet")).rows).toEqual([{ name: "lines", status: "error", detail: expect.stringContaining("not observed") }]);
  const now = await current(await context(root), "select * from item");
  expect(() => ask(warehousePath(root)!, "with x as (select 1) delete from item", {}, now.fill)).toThrow(/readonly/);
  const db = (await warehouse(root))!;
  expect(tables(db).map((t) => t.table)).not.toContain("item" as never);
  db.close();
});

test("a read that may not start a provider answers from the accepted result, and says at which revision", async () => {
  const native = (id: string) => put("native.sh", `printf '{"schema":1,"revision":"%s","pins":[],"items":[{"id":"${id}","what":"w","state":"open"}]}' "$(git rev-parse HEAD)"\n`);
  const dir = root;
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-current-")));
  try {
    git("init", "-q", "-b", "main");
    put(".haystack", '[register]\nsources = ["provider:native"]\n\n[provider.native]\ncommand = "sh native.sh"\ninputs = ["native.sh"]\n');
    native("K-1");
    git("add", "-A");
    git("commit", "-qm", "one");
    (await warehouse(root))!.close();
    const ids = async (ctx: Awaited<ReturnType<typeof context>>) => {
      const now = await current(ctx, "select id from item");
      return [ask(warehousePath(root)!, "select id from item", {}, now.fill).rows, now.notes.slice(1)];
    };
    expect(await ids(sealed(await context(root)))).toEqual([[], [expect.stringContaining("native has no accepted result yet")]]);
    const hs = (...a: string[]) => Bun.spawnSync([process.execPath, new URL("./cli.ts", import.meta.url).pathname, "--root", root, ...a], { cwd: root });
    hs("facts", "item", "--ids"); // a person's question runs the provider, and accepts nothing
    expect(await ids(sealed(await context(root)))).toEqual([[{ id: "K-1" }], [expect.stringMatching(/^provider native: provisional, from its last run at \w{7}/)]]);
    const v = hs("verify");
    expect(v.exitCode, v.stdout.toString()).toBe(0);
    native("K-2");
    expect(await ids(sealed(await context(root)))).toEqual([[{ id: "K-1" }], [expect.stringMatching(/^provider native: as accepted at \w{7}/)]]);
    expect(await ids(await context(root))).toEqual([[{ id: "K-2" }], []]);
  } finally {
    rmSync(root, { recursive: true, force: true });
    root = dir;
  }
}, 20_000);

test("only the tables a question names are read; history alone reads none of them", async () => {
  expect(relationsOf("select f.file from test_file f join pin p on p.spec = f.file")).toEqual({ history: ["test_file"], now: ["pin"] });
  expect(await current(await context(root), "select * from item_event")).toMatchObject({ notes: [] });
  const out = Bun.spawnSync([process.execPath, new URL("./cli.ts", import.meta.url).pathname, "--root", root, "facts", "query", "select id from capability order by id"], { cwd: root }).stdout.toString();
  expect(out).toStartWith("  id\n  clock\n  lamp\n  · current state: this checkout at ");
  expect(readFileSync(join(root, "r.md"), "utf8")).toBe(REGISTER);
});

test("a repository whose specs read two million files between them is still asked by path, in a moment (NS-709)", async () => {
  const big = realpathSync(mkdtempSync(join(tmpdir(), "hs-reads-")));
  try {
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: big, stdin: "ignore" });
    writeFileSync(join(big, ".haystack"), "");
    const store = join(big, ".git/haystack", PROOFS);
    mkdirSync(join(store, ".."), { recursive: true });
    const inputs = Array.from({ length: 2000 }, (_, i) => ["f", `src/${i}.ts`]);
    const all = inputs.map((_, i) => i);
    const specs = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`t${i}.test.ts`, { inputs: i ? all : all.slice(1), tests: {} }]));
    writeFileSync(store, Bun.zstdCompressSync(JSON.stringify({ version: VERSION, inputs, specs })));
    const sql = "select count(*) n, min(spec) first from reads where path = $path";
    const now = await current(await context(big), sql);
    const began = performance.now();
    expect(ask(":memory:", sql, { path: "src/0.ts" }, now.fill).rows).toEqual([{ n: 999, first: "t1.test.ts" }]);
    expect(performance.now() - began).toBeLessThan(1500); // written out pair by pair it took over 2 s, and before that it never answered
    // What changed is looked up in what was read, whichever of the two reports asks: never every pair written out and then matched (NS-774).
    for (const name of ["at-stake", "reached"]) {
      const db = new Database(":memory:");
      (await current(await context(big), REPORTS[name]!.sql)).fill(db);
      const plan = (db.query(`explain query plan ${REPORTS[name]!.sql}`).all() as { detail: string }[]).map((p) => p.detail);
      expect(plan.filter((d) => /^SCAN t\b/.test(d)), name).toEqual([]);
      db.close();
    }
  } finally {
    rmSync(big, { recursive: true, force: true });
  }
});

test("a column that shares a table's name does not fill the table", () => {
  expect(relationsOf("select p.spec, item from pin p join proves v on v.pin = p.id order by item").now).toEqual(["pin", "proves"]);
  expect(relationsOf("with x (spec) as (select 1) select i.id from item i, capability c where i.id in (select item from lane)").now).toEqual(["item", "capability", "lane"]);
});

test("an item's row says which other items its text names, each as a word of its own (NS-788)", async () => {
  try {
    put("r.md", `${REGISTER.trimEnd()}\n${["| N-1 | after A-1, (A-2) and A-1 again; not A-11, xA-1, A-1-b nor N-1 itself | debt | open | P3 | lamp |", "| R.7 | nothing | debt | open | P3 | lamp |", "| N-2 | see R.7. | debt | open | P3 | lamp |", "| N-3 | R.70 and aR.7 | debt | open | P3 | lamp |"].join("\n")}\n`);
    expect((await question("select id, names from item where id in ('N-1', 'N-2', 'N-3') order by id")).rows).toEqual([{ id: "N-1", names: "A-1 A-2" }, { id: "N-2", names: "R.7" }, { id: "N-3", names: "" }]);
  } finally {
    put("r.md", REGISTER);
  }
});

test("a file's lines are counted once for its content, and counted again when it changes, staged or not (NS-727)", async () => {
  const lines = async (path: string) => (await question("select lines from file where path = $path", { path })).rows[0]?.lines;
  put("src/long.ts", "1\n2\n3\n");
  symlinkSync("long.ts", join(root, "src/link.ts"));
  git("add", "-A");
  git("commit", "-qm", "long");
  expect(await lines("src/long.ts")).toBe(3);
  const db = (await warehouse(root))!;
  const blob = git("rev-parse", "HEAD:src/long.ts").trim();
  expect(db.query("select lines from blob_lines where blob = ?").get(blob)).toEqual({ lines: 3 });
  db.run("update blob_lines set lines = 30 where blob = ?", [blob]); // so that an answer shows where it came from
  db.close();
  expect(await lines("src/long.ts")).toBe(30);
  put("src/long.ts", "1\n2\n");
  expect(await lines("src/long.ts")).toBe(2);
  expect(await lines("src/link.ts")).toBe(2); // the link itself did not change
  git("add", "-A");
  expect(await lines("src/long.ts")).toBe(2);
  git("commit", "-qm", "shorter");
  expect(await lines("src/long.ts")).toBe(2);
  unlinkSync(join(root, "src/long.ts"));
  expect((await question("select path, lines from file where path like 'src/l%' order by path")).rows).toEqual([{ path: "src/lamp.ts", lines: 0 }]);
});
