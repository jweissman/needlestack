// NS-366: the brief before work answers for an item, a path and some words, and every line says where it is from.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { contextOf, itemHere, renderContext, type Context } from "./context.ts";
import { askedAll, report } from "./asking.ts";
import { current, currentOf } from "./current.ts";
import { ask } from "./fact-reports.ts";
import { termsOf } from "./terms.ts";

let root: string;
let hour = 10; // each commit an hour after the last
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdin: "ignore", stderr: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: `2026-02-03T${hour}:00:00Z`, GIT_AUTHOR_DATE: `2026-02-03T${hour}:00:00Z` } });
  if (r.exitCode) throw new Error(r.stderr.toString());
};
const write = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
const commit = (subject: string, files: Record<string, string>) => {
  for (const [p, t] of Object.entries(files)) write(p, t);
  git("add", "-A");
  git("commit", "-qm", subject);
  hour++;
};
const brief = async (...words: string[]) => (await contextOf({ fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" }, words))!;
const ids = (c: Context, part: string) => c.parts.find((p) => p.part === part)?.rows.map((r) => r.id) ?? [];
const row = (id: string, what: string, state: string, needs = "") => `| ${id} | ${what} | requirement | ${state} | P2 | kitchen | ${needs} |\n`;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-context-"));
  git("init", "-q", "-b", "main");
  const head = "| ID | What | Kind | State | Pri | Capability | Needs |\n| --- | --- | --- | --- | --- | --- | --- |\n";
  const items = row("K-1", "The oven heats evenly", "closed") + row("K-2", "The kettle whistles when water boils", "closed") + row("K-3", "The kettle stops whistling once lifted", "open", "K-1") + row("K-30", "Plates stack without wobbling", "open", "K-3") + row("K-4", "Tidy src/oven.ts, as K-3 asks", "open") + row("K-5", "`oven.ts` leaves its door open, unlike src/plates.ts; see also shoven.ts", "open");
  commit("start", {
    ".haystack": '[register]\nsources = ["docs/register.md"]\n\n[atlas]\nsources = ["docs/atlas.md"]\n\n[boundary.components]\nmodules = { all = ["src/**"] }\nfiles = ["src/**/*.ts"]\nignore = ["**/*.test.ts"]\n',
    "docs/register.md": `# Register\n\n${head}${items}`,
    "docs/atlas.md": "# Atlas\n\n## Kitchen\n\n### Kitchen (`kitchen`)\n",
    "docs/decisions/2026-01-02-kettles.md": "# Kettles whistle\n\nK-3 follows from this; see src/kettle.ts.\n",
    "src/plates.ts": "export const plates = 1;\n",
  });
  commit("K-1: even heat", { "src/oven.ts": "export const oven = 1;\n", "src/oven.test.ts": "1;\n" });
  commit("K-2: the kettle whistles", { "src/kettle.ts": 'import { oven } from "./oven.ts";\nexport const kettle = oven;\n', "src/kettle.test.ts": "1;\n" });
  commit("K-3: first try", { "docs/try.md": "# A try\n" });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a file the item names comes first, with the test named for it, and is not guessed at again", async () => {
  const c = await brief("K-5");
  expect(ids(c, "names")).toEqual(["src/oven.ts", "src/plates.ts", "src/oven.test.ts"]); // by its name or its path, and shoven.ts is not oven.ts
  expect(c.parts.find((p) => p.part === "names")!.rows.at(-1)!.says).toBe("the test of src/oven.ts");
  expect(ids(c, "likely")).not.toContain("src/oven.ts");
  expect(ids(await brief("K-3"), "names")).toEqual([]);
});

test("an item's brief: what it needs and holds up, earlier work, what names it, and the files its likest item changed", async () => {
  const c = await brief("k-3");
  expect([c.about, c.subject]).toEqual(["item", "K-3"]);
  expect(ids(c, "needs")).toEqual(["K-1"]);
  expect(ids(c, "holds up")).toEqual(["K-30"]);
  expect(ids(c, "named by")).toEqual(["K-4"]); // K-30 is another item, not K-3 named
  expect(ids(c, "document")).toEqual(["docs/decisions/2026-01-02-kettles.md"]);
  expect(c.parts.find((p) => p.part === "attempt")!.rows[0]!.says).toBe("K-3: first try");
  expect(ids(c, "likely").slice(0, 2).sort()).toEqual(["src/kettle.test.ts", "src/kettle.ts"]);
  expect(ids(c, "likely")).not.toContain("src/plates.ts");
});

test("a path's documents are those that name it as a word of its own, and what is read for one path is not kept for the next (NS-1089)", async () => {
  const decisions = "docs/decisions/2026-01-02-kettles.md";
  expect(ids(await brief("src/kettle.ts"), "document")).toEqual([decisions]); // a full stop follows it there
  expect(ids(await brief("src/oven.ts"), "document")).toEqual([]);
  expect(ids(await brief("src"), "document")).toEqual([decisions]);
  // The text is cut to where the path stands, with a letter on each side: what decides is what decided over the whole text.
  const config = await readHaystackConfig(root);
  const texts = ["src/a.ts", "x src/a.ts", "src/a.tsx", "my-src/a.ts", "my-src/a.ts, then src/a.ts", "src/a.ts-b src/a.ts_", "\u{1F600}src/a.ts\u{1F600}", "src/a.ts\nsrc/a.ts", "src/b.ts"];
  const holds = (text: string) => /(?<![A-Za-z0-9_-])src\/a\.ts(?![A-Za-z0-9_-])/.test(text);
  texts.forEach((text, i) => write(`docs/decisions/2026-01-1${i}-t.md`, `# T${i}\n\n${text}`));
  try {
    const ctx = { fresh: true, root, config, runner: "test", revision: "test" };
    const said = (await askedAll(ctx, [report(ctx, "context-path", { path: "src/a.ts", top: 99 })]))![0]!;
    const named = [...new Set([...JSON.stringify(said.rows).matchAll(/2026-01-1(\d)-t/g)].map((m) => m[1]!))].sort();
    expect(named).toEqual(texts.flatMap((text, i) => (holds(text) ? [String(i)] : [])));
    expect(named).toEqual(["0", "1", "4", "6", "7"]);
  } finally {
    texts.forEach((_, i) => rmSync(join(root, `docs/decisions/2026-01-1${i}-t.md`)));
  }
});

test("a path's brief: who imports it, its specs, the items it was changed for and the open work that names it", async () => {
  const c = await brief("./src/oven.ts");
  expect([c.about, c.subject]).toEqual(["path", "src/oven.ts"]);
  expect(ids(c, "imported by")).toEqual(["src/kettle.ts"]);
  expect(c.parts.find((p) => p.part === "spec")!.rows).toEqual([{ id: "src/oven.test.ts", says: "is named for it", source: "src/oven.test.ts" }]);
  expect(ids(c, "changed for")).toEqual(["K-1"]);
  expect(ids(c, "open work")).toEqual(["K-4"]);
  const folder = await brief("src/");
  expect(folder.parts[0]).toMatchObject({ part: "file", whole: 5 });
  expect(ids(folder, "imports")).toEqual([]); // what is inside imports only what is inside
});

test("words find items, documents and files whatever their number or case, and say which command asks the same", async () => {
  const c = await brief("Which kettles?");
  expect(c.about).toBe("words");
  expect(ids(c, "item").sort()).toEqual(["K-2", "K-3"]);
  expect(ids(c, "item")[0]).toBe("K-3"); // open before closed
  expect(ids(c, "document")).toEqual(["docs/decisions/2026-01-02-kettles.md"]);
  expect(ids(c, "file")).toEqual(["src/kettle.ts", "src/kettle.test.ts"]);
  expect(c.asks).toBe(`hs facts report context-words words='["kettle"]'`);
  expect((await brief("src/toaster.ts")).notes[0]).toBe("no committed file or folder src/toaster.ts: read as words");
});

test("each word's row says how many things of its kind have it and how many have any, as counting the table would", async () => {
  const sql = "select count(*) rows, count(distinct kind) kinds, sum(things <> (select count(*) from term u where u.kind = t.kind and u.term = t.term) or kind_things <> (select count(distinct id) from term u where u.kind = t.kind)) wrong, max(case when kind = 'item' and term = 'kettle' then things || ' of ' || kind_things end) kettle from term t";
  const now = await current({ fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" }, sql);
  expect(ask(":memory:", sql, {}, now.fill).rows).toEqual([{ rows: expect.any(Number), kinds: 3, wrong: 0, kettle: "2 of 6" }]); // NS-775
});

test("a question about an item, or about words, is given their rows alone and answers as it does of the whole table (NS-781)", async () => {
  const ctx = { fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
  for (const [name, params] of [["context-item", { id: "K-3" }], ["context-item", { id: "K-1" }], ["context-words", { words: '["kettle","oven"]' }]] as const) {
    const { about, ...whole } = report(ctx, name, params);
    expect(about).toBeDefined();
    const [few, all] = [await askedAll(ctx, [{ ...whole, about }]), await askedAll(ctx, [whole])];
    expect(all![0]!.rows.length).toBeGreaterThan(1);
    expect(few).toEqual(all);
  }
  // A repository's own report of the name may read any word; so may a question of no report.
  expect(report({ ...ctx, config: { ...ctx.config, report: { "context-item": { sql: "select 1" } } } }, "context-item", { id: "K-3" }).about).toBeUndefined();
  const sql = "select count(*) rows, sum(abs(norm - (select sqrt(sum(ln(1.0 * u.kind_things / u.things) * ln(1.0 * u.kind_things / u.things))) from term u where u.kind = t.kind and u.id = t.id)) > 1e-9) wrong from term t";
  const count = async (words?: string[]) => ask(":memory:", sql, {}, (await currentOf(ctx, [sql], ["term"], words && { words })).fill).rows[0] as { rows: number; wrong: number };
  const every = await count();
  expect(every.wrong).toBe(0);
  expect((await count(["kettle"])).rows).toBeLessThan(every.rows);
});

test("a tracked file that is not there is left out, whatever git was told of it, and so is a link to nothing", async () => {
  symlinkSync("nowhere.ts", join(root, "src/link.ts"));
  git("add", "src/link.ts");
  git("update-index", "--assume-unchanged", "src/plates.ts");
  git("update-index", "--skip-worktree", "src/kettle.test.ts");
  for (const p of ["src/plates.ts", "src/kettle.test.ts", "src/oven.test.ts"]) rmSync(join(root, p));
  const sql = "select path from file where path glob 'src/*' order by path";
  const now = await current({ fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" }, sql);
  expect(ask(":memory:", sql, {}, now.fill).rows.map((r) => r.path)).toEqual(["src/kettle.ts", "src/oven.ts"]); // NS-775
  git("update-index", "--no-assume-unchanged", "src/plates.ts");
  git("update-index", "--no-skip-worktree", "src/kettle.test.ts");
  git("reset", "-q", "--hard");
});

test("every row has a source, and the answer to nothing says so", async () => {
  for (const c of [await brief("K-3"), await brief("src"), await brief("kettle", "oven")]) for (const p of c.parts) for (const r of p.rows) expect([p.part, r.id, !!r.source]).toEqual([p.part, r.id, true]);
  expect(renderContext(await brief("submarine"))).toStartWith("CONTEXT  nothing here speaks of submarine");
  expect(brief("K-99")).rejects.toThrow("no item K-99");
  expect(brief("the")).rejects.toThrow("nothing to look for");
});

test("the brief is one page: a part's name and its total in the margin, its rows as there is room; --top gives every row whole (NS-1000)", () => {
  const long = "a sentence that goes on for a good while after it has said what it had to say, as a register's rows do";
  const part = (name: string, whole: number, n = Math.min(8, whole)) => ({ part: name, whole, rows: Array.from({ length: n }, (_, i) => ({ id: `src/${name.replace(" ", "-")}-${i}.ts`, says: long, source: i % 2 ? "abc1234" : "" })) });
  const c: Context = { schema: 1, about: "path", subject: "src/a.ts", asks: "hs facts report context-path path=src/a.ts", notes: [], parts: [part("file", 1), part("imported by", 60), part("spec", 683), part("changed for", 98), part("changes with", 9), part("open work", 2), part("document", 13)] };
  const page = renderContext(c).split("\n");
  expect(page.length).toBeLessThanOrEqual(24);
  expect(Math.max(...page.map((l) => l.length))).toBeLessThanOrEqual(100);
  const at = page.findIndex((l) => l.startsWith("  imported by  "));
  expect(page[at]).toBe("  imported by   src/imported-by-0.ts · src/imported-by-1.ts · src/imported-by-2.ts");
  expect(page[at + 1]).toStartWith("    60 in all   src/imported-by-3.ts");
  expect(page.find((l) => l.includes("src/spec-1.ts"))).toMatch(/^ {4}683 in all {2}src\/spec-1\.ts {2}a sentence .*… {2}\(abc1234\)$/);
  // All there is of a part is not counted, and the rest of the others is one line away.
  expect(page.find((l) => l.includes("src/open-work-1.ts"))).toStartWith(" ".repeat(16));
  expect(page.filter((l) => l.includes("--top"))).toEqual(["  more          hs context src/a.ts --top 683   every row"]);
  expect(page.at(-1)).toBe("                hs facts report context-path path=src/a.ts");
  // A part of one row says its total too, and a short name leaves room for it.
  expect(renderContext({ ...c, parts: [part("doc", 1204, 1)] }).split("\n").slice(1, 3).map((l) => l.slice(0, 20).trimEnd())).toEqual(["  doc            src", "    1204 in all"]);
  const every = renderContext({ ...c, parts: [part("imported by", 60, 60), part("spec", 12, 12)] }, {}, true);
  expect(every.split("\n").filter((l) => l.includes(".ts  a sentence"))).toHaveLength(72);
  expect(every).not.toContain("in all");
});

test("alone, it is about the item a branch's commits lead with; on the trunk nothing is under way", async () => {
  const ctx = async () => ({ fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" });
  expect(await itemHere(await ctx())).toBeUndefined();
  git("checkout", "-qb", "work");
  commit("Tidy, nobody's", { "src/a.ts": "1;\n" });
  commit("K-4: tidied", { "src/oven.ts": "export const oven = 2;\n" });
  expect(await itemHere(await ctx())).toBe("K-4");
  git("checkout", "-q", "main");
});

test("a plan says which candidates later commits or closed items already name (NS-706)", async () => {
  const plan = () => Bun.spawnSync([process.execPath, new URL("./cli.ts", import.meta.url).pathname, "--root", root, "sprint", "plan"], { cwd: root, stdin: "ignore" }).stdout.toString();
  write(".haystack", `${await Bun.file(join(root, ".haystack")).text()}\n[stream.all]\nwhere = "kind = requirement"\n`);
  const text = plan();
  expect(text).toContain('look first at what is left: 1 commit since it was filed names it, the last "K-3: first try" → hs context K-3');
  expect(text.match(/look first/g)).toHaveLength(1); // nobody has begun K-4 on the trunk
  write("docs/register.md", (await Bun.file(join(root, "docs/register.md")).text()).replace("| The oven heats evenly |", "| The oven heats evenly, which K-4 asked |"));
  expect(plan()).toContain("look first at what is left: closed K-1 cites it → hs context K-4");
  git("checkout", "-q", "--", ".");
});

test("a text's words: common ones left out, plurals as their singular", () => expect(termsOf("The caches, and which entries pass?")).toEqual(["cache", "entry", "pass"]));
