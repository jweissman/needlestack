// NS-685, NS-686: any table of facts answers the register's own flags, and the history of the code is facts like the rest.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askSql } from "./table-sql.ts";
import { CURRENT, FACT_TABLES } from "./fact-tables.ts";
import { leading } from "./item-history.ts";
import { columnsOf, warehousePath } from "./warehouse.ts";

const CLI = new URL("./cli.ts", import.meta.url).pathname;
let root = "";
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const git = (env: Record<string, string>, ...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (r.exitCode) throw new Error(r.stderr.toString());
};
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const commit = (days: number, subject: string) => {
  git({}, "add", "-A");
  git({ GIT_AUTHOR_DATE: ago(days), GIT_COMMITTER_DATE: ago(days) }, "commit", "-qm", subject);
};
const hs = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, CLI, "--root", root, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const rows = (...a: string[]) => {
  const r = hs("facts", ...a, "--json");
  if (r.code) throw new Error(r.err);
  return JSON.parse(r.out).rows as Record<string, unknown>[];
};
const lines = (n: number) => "x();\n".repeat(n);
const register = (lamp: string, clock: string) =>
  put("r.md", `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| A-1 | the lamp flickers #glow #retro #found-cold-trial | defect | ${lamp} | P1 | lamp |\n| A-2 | wind it #retro | requirement | open | P2 | clock |\n| A-3 | it ticks twice | defect | ${clock} | P0 | clock |\n| A-10 | paint it | requirement | open | | |\n`);

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-ask-")));
  git({}, "init", "-q", "-b", "main");
  put(".haystack", `[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "atlas.md"\n\n[epic.light]\nwhere = "tag = glow or pri = P0"\n\n[stream.first]\nwhere = "facet = defects"\n
[ratchet.debt]\ncommand = "exit 9"\nbaseline = "debt.json"\n\n[boundary.components]\nfiles = []\nmodules = { lamp = ["src/lamp*.ts"], rest = ["src/**"] }\ncapabilities = { lamp = ["lamp"], rest = ["clock"] }\n`);
  put("atlas.md", "# Atlas\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → src/lamp.test.ts › `lights`\n- `clock` The clock\n  - pin: it ticks → src/clock.test.ts › `ticks`\n");
  register("open", "open");
  put("debt.json", '{"value": 5}');
  put("src/lamp.ts", lines(10));
  put("src/lamp.test.ts", lines(20));
  put("src/clock.ts", lines(100));
  put("src/clock.test.ts", lines(5));
  put("logo.png", "\u0000\u0001\n\u0000");
  commit(20, "Start");
  put("src/lamp.ts", `${lines(10)}y();\n`);
  register("closed", "open");
  commit(10, "A-1: steady the lamp");
  for (const n of [1, 2]) {
    put("src/lamp.ts", lines(10 + n));
    put("src/clock.ts", lines(100 + n));
    commit(8 - n, `A-2: wind it, part ${n} (after A-1)`);
  }
  git({}, "checkout", "-qb", "work");
  put("debt.json", '{"value": 7}');
  const receipt = (status: string, at: string, inputs: string, execution = "ran") => ({ capability: "suite", status, finished_at: at, inputs, support: { duration_ms: 60_000, execution } });
  mkdirSync(join(root, ".git/haystack"), { recursive: true });
  for (const r of [receipt("failed", ago(3), "i1"), receipt("passed", ago(2), "i1"), receipt("failed", ago(1), "i2"), receipt("passed", ago(1), "i1", "reused")]) appendFileSync(join(root, ".git/haystack/receipts.ndjson"), `${JSON.stringify(r)}\n`);
}, 30_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a table is asked with the register's own flags, and picks what hs register picks", () => {
  for (const where of ["state = open", "tag = retro", "epic = light", "stream = first and pri <= P0", "not facet = defects", "capability != lamp", "what ~ IT"]) {
    const ids = hs("register", "--where", where, "--ids").out.split("\n").filter(Boolean);
    expect({ where, ids: rows("item", "--where", where).map((r) => r.id) as string[] }).toEqual({ where, ids });
    expect(hs("facts", "item", "--where", where, "--ids").out.split("\n").filter(Boolean)).toEqual(ids);
  }
  expect(rows("item", "--by", "tag")).toEqual([{ tag: "(none)", n: 2 }, { tag: "retro", n: 2 }, { tag: "found-cold-trial", n: 1 }, { tag: "glow", n: 1 }]);
  expect(rows("item", "--fields", "id,component", "--order", "-pri", "--limit", "2")).toEqual([{ id: "A-2", component: "rest" }, { id: "A-1", component: "lamp" }]);
  const { out } = hs("facts", "item", "--where", "id = A-10");
  expect(out.split("\n")[0]!.trim().split(/\s+/)).toEqual(["id", "state", "kind", "stream", "facet", "line", "what"]); // columns nothing is in are left out
});

test("what is so now is answered without a warehouse; what happened is asked the same way, with when it happened", () => {
  expect(existsSync(warehousePath(root)!)).toBe(false);
  expect(rows("receipt", "--by", "status")).toEqual([{ status: "failed", n: 2 }, { status: "passed", n: 2 }]);
  expect(existsSync(warehousePath(root)!)).toBe(true);
  expect(rows("receipt", "--where", "status = failed and at >= -36h", "--fields", "inputs")).toEqual([{ inputs: "i2" }]);
  expect(rows("file_change", "--where", "path = lamp.ts", "--fields", "added,removed", "--limit", "2")).toEqual([{ added: 1, removed: 0 }, { added: 1, removed: 1 }]);
});

test("every table answers with no flags at all, and what is not a question is refused in words with exit 2", () => {
  for (const t of [...Object.keys(CURRENT), ...FACT_TABLES]) expect(() => rows(t, "--limit", "1")).not.toThrow();
  const no = (...a: string[]) => {
    const r = hs("facts", ...a);
    expect(r.code).toBe(2);
    return r.err;
  };
  expect(no("lamps")).toContain('no table "lamps": item, capability');
  expect(no("item", "--where", "zed = 1")).toContain('no field "zed"; the fields are id, pri');
  expect(no("item", "--by", "zed")).toContain('no field "zed"');
  expect(no("item", "--limit", "0")).toContain("--limit takes a number from 1");
  expect(no("item", "state = open")).toContain('a condition is --where "FIELD = VALUE"');
  expect(no("invocation", "--ids")).toContain("invocation has no ids to print");
  expect(askSql("test_file", columnsOf("test_file"), { where: "at >= -7d and failed > 0", by: ["file"] })).toStartWith('select coalesce(t."file"');
}, 30_000);

test("code by the defects fixed in it: only a subject that starts with the defect counts, only code, and only what is still here", () => {
  expect(rows("report", "hot-files")).toEqual([
    { path: "src/lamp.ts", component: "lamp", lines: 12, defects_fixed: 1, commits: 4, lines_changed: expect.any(Number), last_changed: ago(6).slice(0, 10) },
    { path: "src/clock.ts", component: "rest", lines: 102, defects_fixed: 0, commits: 3, lines_changed: 102, last_changed: ago(6).slice(0, 10) },
  ]);
  expect(rows("report", "code-risk").map((r) => [r.component, r.lines, r.defects_fixed, r.tests_per_line])).toEqual([["lamp", 12, 1, 1.67], ["rest", 102, 0, 0.05]]);
  expect(rows("report", "changes-together", "times=2")).toEqual([{ path: "src/clock.ts", with_path: "src/lamp.ts", together: 3, share: 1 }]);
  expect(rows("file", "--by", "kind")).toEqual([{ kind: "data", n: 3 }, { kind: "code", n: 2 }, { kind: "doc", n: 2 }, { kind: "test", n: 2 }]);
});

test("how long defects live, which capabilities outran their pins, and what a gate cost", () => {
  expect(rows("report", "defect-life")).toEqual([
    { part: "rest", closed: 0, median_days: null, open: 1, oldest_open_days: 20, open_past_median: "A-3" },
    { part: "lamp", closed: 1, median_days: 10, open: 0, oldest_open_days: null, open_past_median: null },
  ]);
  expect(rows("report", "stale-capabilities", "commits=2")).toEqual([{ capability: "clock", commits: 2, specs_changed: ago(20).slice(0, 10), code_changed: ago(6).slice(0, 10), specs: 1 }]);
  expect(rows("report", "gate-cost")).toEqual([{ capability: "suite", runs: 4, from_record: 1, minutes: 3, mean_s: 60, longest_s: 60, failed: 2, then_passed: 1 }]);
});

test("how defects were found: said by a tag, read from exact words, or not said (NS-650)", () => {
  // A-1 names its route by a tag; A-3 has nothing that says.
  expect(rows("report", "found-by", "by=capability")).toEqual([
    { part: "lamp", defects: 1, said: 1, from_words: 0, not_said: 0, by_checks: 0, review: 0, cold_trial: 1, issue: 0, owner: 0, adopter: 0, past_checks_at_least_pct: 100 },
    { part: "clock", defects: 1, said: 0, from_words: 0, not_said: 1, by_checks: null, review: null, cold_trial: null, issue: null, owner: null, adopter: null, past_checks_at_least_pct: 0 },
  ]);
  const add = (...a: string[]) => hs("register", "add", "--what", "the bell is late", "--kind", "defect", ...a);
  expect(add("--found", "gate").out).toContain("the bell is late #found-gate");
  expect(add("--found", "luck").err).toContain("expected one of gate, ci, agent, review, cold-trial, owner, issue, adopter");
});

test("what lint says, what needs a ruling, the design documents and the id leases are tables like the rest (NS-702)", () => {
  put("docs/design/2026-12-01-bells.md", "# Bells (2026-12-01)\n\nStatus: proposed\n\nA-2 rings.\n\n## Open\n\n- Which bell rings first?\n");
  put("docs/decisions/2026-12-02-doors.md", "# Doors\n\nThey open inwards (A-1, not B-9).\n");
  try {
    const said = JSON.parse(hs("lint", "--json").out) as { errors: { rule: string; where: string }[]; warnings: { rule: string; where: string }[] };
    expect(rows("finding", "--fields", "level,rule,place")).toEqual([...said.errors.map((f) => ["error", f]), ...said.warnings.map((f) => ["warning", f])].map(([level, f]) => ({ level, rule: (f as { rule: string }).rule, place: (f as { where: string }).where })));
    const asked = JSON.parse(hs("decide", "--json").out);
    expect(rows("question", "--fields", "id,place")).toEqual((asked.questions ?? asked).map((q: { id: string; where: string }) => ({ id: q.id, place: q.where })));
    expect(rows("question", "--where", "kind = design")).toMatchObject([{ question: "accept Bells?", place: "docs/design/2026-12-01-bells.md" }]);
    expect(rows("question", "--where", "kind = open")).toEqual([]); // the bullet's document is itself the question, and no open item names it
    expect(rows("doc", "--fields", "title,date,proposed,items")).toEqual([
      { title: "Bells", date: "2026-12-01", proposed: 1, items: "A-2" },
      { title: "Doors", date: "2026-12-02", proposed: 0, items: "A-1" },
    ]);
    expect(rows("doc", "--where", "items = A-1 and text ~ inwards", "--fields", "path")).toEqual([{ path: "docs/decisions/2026-12-02-doors.md" }]);
    expect(rows("lease")).toEqual([]);
    expect(hs("lease", "ids", "--lane", "attic", "--count", "3", "--apply").code).toBe(0);
    expect(rows("lease")).toEqual([{ lane: "attic", prefix: "A", first: 12, last: 14, used: 0, live: 1, at: expect.any(String) }]);
  } finally {
    rmSync(join(root, "docs"), { recursive: true });
  }
});

test("the kept numbers a branch moves, and whether the trunk would take each", () => {
  const moved = (value: string) => (put("debt.json", value), rows("report", "ratchets-moved"));
  expect(moved('{"value": 7}')).toEqual([{ file: "debt.json", name: "", was: 5, now: 7, ratchet: "debt", way: "looser" }]);
  expect(moved('{"value": 4}')[0]).toMatchObject({ way: "tighter" });
  expect(moved('{"value": 5}')).toEqual([]);
});

test("a commit is the work of the items its subject starts with, not of those it mentions", () => {
  expect(leading("NS-1 NS-2, AB-3: both (after NS-4)")).toEqual(["NS-1", "NS-2", "AB-3"]);
  expect(leading("NS-10: not NS-1")).toEqual(["NS-10"]);
  for (const none of ["Land NS-1", "NS-1x: a word", "ns-1: small"]) expect(leading(none)).toEqual([]);
});
