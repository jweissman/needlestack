// What one answer promises (docs/design/2026-12-23-silver-read-contract.md): questions asked together see one state, and only what they read is loaded.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { asked, askedAll } from "./asking.ts";
import { context } from "./commands/kit.ts";
import { sealed } from "./observation.ts";
import { relationsOf, warehousePath } from "./warehouse.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-asking-")));
  made.push(root);
  const git = (...a: string[]) => expect(Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdin: "ignore" }).exitCode).toBe(0);
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, "r.md"), "| id | what | kind | state |\n|---|---|---|---|\n| A-1 | a lamp | defect | open |\n");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
  git("add", "-A");
  git("commit", "-qm", "one");
});

test("questions asked together see one state, though another writes between them; the next ones see the new one (NS-735)", async () => {
  const count = { sql: "select count(*) as n from receipt" };
  await askedAll(await context(root), [count]);
  // Another process, as another lane's hs is.
  const write = () => Bun.spawnSync([process.execPath, "-e", `const db = new (require("bun:sqlite").Database)(${JSON.stringify(warehousePath(root)!)}); try { db.run("insert into receipt (key, source) values ('new', 'another')"); console.log("written"); } catch (e) { console.log(e.code); }`], { stdin: "ignore" }).stdout.toString().trim();
  // Another writer, just after the first of the questions is answered.
  const { query } = Database.prototype;
  const tried: unknown[] = [];
  let asks = 0;
  Database.prototype.query = function (this: Database, sql: string) {
    if (sql === count.sql && ++asks === 2) tried.push(write());
    return query.call(this, sql);
  } as typeof query;
  try {
    const both = (await askedAll(await context(root), [count, count]))!;
    expect(both.map((a) => a.rows)).toEqual([[{ n: 0 }], [{ n: 0 }]]);
  } finally {
    Database.prototype.query = query;
  }
  expect(tried).toEqual(["SQLITE_BUSY"]); // it waits for the reader, where it may wait
  expect(write()).toBe("written");
  // Nor does a closed reader hold the file from this process (its statements outlive it).
  const own = new Database(warehousePath(root)!);
  own.transaction(() => own.run("delete from invocation")).immediate();
  own.close();
  expect((await askedAll(await context(root), [count, count]))!.map((a) => a.rows)).toEqual([[{ n: 1 }], [{ n: 1 }]]);
});

test("only the tables a question reads are loaded, and only they are spoken for (NS-736)", async () => {
  const ctx = sealed(await context(root));
  const answer = async (sql: string) => {
    const a = (await asked(ctx, sql))!;
    return [a.rows, a.notes];
  };
  expect(await answer("select 'ci_run' as label")).toEqual([[{ label: "ci_run" }], []]);
  expect(await answer("select 1 as receipt /* from ci_run */ -- join item")).toEqual([[{ receipt: 1 }], []]);
  expect(await answer("with ci_run (item) as (select 2) select item from ci_run")).toEqual([[{ item: 2 }], []]);
  // Named, but left out by SQLite, since a run has one key: it exists, and nothing is loaded for it.
  expect(relationsOf("select i.id from item i left join ci_run r on r.key = i.id")).toEqual({ history: [], now: ["item"] });
  expect(await answer("select i.id from item i left join ci_run r on r.key = i.id")).toEqual([[{ id: "A-1" }], [expect.stringContaining("current state")]]);
  expect(existsSync(warehousePath(root)!)).toBe(false);
  expect(await answer("select count(*) n from ci_run")).toEqual([[{ n: 0 }], ["no CI runs are mirrored here: hs facts refresh github"]]);
  expect(asked(ctx, "select nope from ci_run")).rejects.toThrow("no such column: nope");
  expect(asked(ctx, "select 1; delete from item")).rejects.toThrow("one statement");
});
