// A column that is dear to fill is filled only for a question that names it (NS-1022): a label in quotes is no name, and a column that is asked for is never empty for it.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { namesOnly } from "./current.ts";
import { idsNamed } from "./decide.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-columns-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const FILES = {
  ".haystack": '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n\n[stream.light]\nwhere = "capability = lamp"\n\n[epic.glow]\nwhere = "tag = ux"\n\n[boundary.components]\nmodules = { house = ["src/**"] }\n',
  "r.md": "| id | what | kind | state | capability |\n|---|---|---|---|---|\n| A-1 | light, as A-2 has it #ux | defect | open | lamp |\n| A-2 | dark | defect | open | lamp |\n",
  "a.md": "# A\n\n## I. House\n\n- `lamp` Lamp\n  - pin: it can't go dark → src/a.test.ts › works\n",
  "src/a.test.ts": 'import { test } from "bun:test";\ntest("works", () => {});\n',
  "docs/design/one.md": "# One\n\nWhat A-1 asks, and not B-7.\n",
};
for (const [path, text] of Object.entries(FILES)) mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text);
const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
git("init", "-q", "-b", "main"), git("add", "-A"), git("commit", "-qm", "one");
const ask = (sql: string): Record<string, unknown>[] => JSON.parse(Bun.spawnSync(["bun", join(import.meta.dir, "../../../bin/hs"), "--root", root, "facts", "query", sql, "--json"], { stdout: "pipe", stderr: "pipe" }).stdout.toString()).rows;

test("each column filled on demand holds its value when it is named, quoted as a name, starred, or joined by nature", () => {
  const item = { stream: "light", facet: "defects", epics: "glow", tags: "ux", names: "A-2" };
  expect(ask("select stream, facet, epics, tags, names from item where id = 'A-1'")).toEqual([item]);
  expect(ask(`select "stream", "facet", "epics", "tags", "names" from item where id = 'A-1' -- it's all of them`)).toEqual([item]);
  expect(ask("select * from item where id = 'A-1'")[0]).toMatchObject(item);
  expect(ask("select count(*) n from item natural join (select 'light' stream)")).toEqual([{ n: 2 }]);
  expect(ask("select p.asks, d.text, d.items, f.component from pin p, doc d, file f where f.path = p.spec")).toEqual([{ asks: "limit", text: FILES["docs/design/one.md"], items: "A-1", component: "house" }]);
}, 30_000);

test("texts and comments name no column, and a name in double quotes does", () => {
  const left = (sql: string) => namesOnly(sql).match(/\w+/g);
  expect(left("select 'names', 'it''s text', id from item -- the stream's\n where /* asks */ \"tags\" = 'x'")).toEqual(["select", "id", "from", "item", "where", "tags"]);
  expect(left(`select "it's", names from item where what = 'a'`)).toEqual(["select", "it", "s", "names", "from", "item", "where", "what"]);
});

test("the ids a text names are those the pattern finds, in its order", () => {
  const slow = (t: string) => [...new Set(t.match(/[A-Za-z]\w*-\d+/g) ?? [])];
  const texts = ["NS-1, NS-22 and NS-1 again", "2026-12-24", "A-1-2 A-1B-2 A-1_B-3", "_A-1 1A-2 é-3 éB-4", "-5 A- A-x9 A--1", "A_1-07.", "", "A-1"];
  let seed = 11;
  for (let k = 0; k < 3000; k++) texts.push(Array.from({ length: 12 }, () => "aZ_-109é \n"[(seed = (seed * 48271) % 2147483647) % 10]).join(""));
  for (const t of texts) expect([t, idsNamed(t)]).toEqual([t, slow(t)]);
});
