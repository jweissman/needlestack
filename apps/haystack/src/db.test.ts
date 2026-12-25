// hs db (NS-939): the database under hs facts, raw.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = new URL("./cli.ts", import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), "hs-db-"));
const bare = mkdtempSync(join(tmpdir(), "hs-db-none-"));
afterAll(() => [root, bare].forEach((d) => rmSync(d, { recursive: true, force: true })));
const hsIn = (cwd: string, ...a: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, "--root", cwd, ...a], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const hs = (...a: string[]) => hsIn(root, ...a);
Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
writeFileSync(join(root, "r.md"), "| ID | What |\n| --- | --- |\n| A-1 | one |\n");

test("path names the file without making it; db lists the tables, schema their columns, and query asks one SELECT", () => {
  const path = hs("db", "path");
  expect(path).toMatchObject({ code: 0, err: expect.stringContaining("not made yet") });
  expect(existsSync(path.out.trim())).toBe(false);
  const tables = hs("db");
  expect(tables.code).toBe(0);
  expect(tables.out).toMatch(/^item +read when asked$/m);
  expect(tables.out).toMatch(/^receipt +0 rows$/m);
  expect(existsSync(path.out.trim())).toBe(true);
  expect(JSON.parse(hs("db", "--json").out).schema).toBe(1);
  expect(hs("db", "schema", "item_event").out).toMatch(/^item_event\n(.*\n)*  item text$/m);
  expect(hs("db", "schema").out).toContain("trunk_commit");
  expect(JSON.parse(hs("db", "query", "select count(*) n from item", "--json").out).rows).toEqual([{ n: 1 }]);
}, 60_000);

test("a table there is not, a write and two statements are refused by name", () => {
  writeFileSync(join(bare, ".haystack"), "");
  expect(hs("db", "schema", "itme")).toMatchObject({ code: 2, out: "", err: expect.stringContaining('no table "itme"') });
  expect(hs("db", "query", "delete from receipt")).toMatchObject({ code: 2, out: "", err: expect.stringContaining("hs db query: a question is one SELECT") });
  expect(hs("db", "query", "select 1; select 2").code).toBe(2);
  expect(hs("db", "query", "select * from nope")).toMatchObject({ code: 2, err: expect.stringContaining("nope") });
  expect(hs("db", "drop").code).toBe(2);
  expect(hs("db", "query").code).toBe(2);
  expect(hsIn(bare, "db")).toMatchObject({ code: 1, out: "" });
}, 60_000);
