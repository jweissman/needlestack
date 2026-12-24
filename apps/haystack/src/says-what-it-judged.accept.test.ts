// Acceptance: hs says only what it judged and what it could not read, and takes from a repository's own report only what that report declares.
// Every test runs bin/hs as a program in a small repository of its own.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HS = join(import.meta.dir, "../../../bin/hs");
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const TABLE = "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n";
const row = (id: string) => `| ${id} | a fault | defect | open | P2 | lamp |\n`;

function repository(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-says-")));
  made.push(root);
  const put = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
  for (const [path, text] of Object.entries(files)) put(path, text);
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one"]])
    expect(Bun.spawnSync(["git", ...a], { cwd: root, stdin: "ignore" }).exitCode).toBe(0);
  const hs = (...a: string[]) => {
    const p = Bun.spawnSync([HS, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", COLUMNS: "200", HAYSTACK_OFFLINE: "1" } });
    return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
  };
  return { root, put, hs };
}

// ---- hs check claims no more than its gate judged

/** A ratchet that is broken (4 over a baseline of 0), or holds. */
const ratchet = (prints: number) => `[ratchet.lines]\ncommand = "echo ${prints}"\nbaseline = "lines.json"\ncompare = "nonincreasing"\n`;
const checked = (gate: string, prints: number) => repository({ ".haystack": `[register]\nsources = ["r.md"]\n\n${gate}${ratchet(prints)}`, "r.md": TABLE + row("D-1"), "lines.json": '{"value": 0}' });
const RULE = "register: no open P0";
const NARROW = `[gate.verify]\nrequires = ["${RULE}"]\n\n`;

/** The lines that say well of something the narrow gate never looked at. */
function claimed(texts: string[]): string[] {
  return texts
    .flatMap((t) => t.split("\n"))
    .filter((line) => {
      const rest = line.replaceAll(RULE, "");
      return /\b(ratchets?|pins?|boundar(y|ies))\b/i.test(rest) && /\b(holds?|held|pass(es|ed)?|ok|clean|kept)\b|✓/i.test(rest) && !/\b(not|no|never|none|nothing)\b/i.test(rest);
    });
}
/** Every string in a JSON answer, and `name: true` for each thing it marks as good by name. */
const said = (v: unknown, key = ""): string[] =>
  typeof v === "string" ? [v] : v === true ? [`${key} ok`] : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => said(x, k)) : [];

test("hs check under a gate of one register rule says nothing good of ratchets, pins or boundaries, and names the rule", () => {
  const { hs } = checked(NARROW, 4);
  const r = hs("check");
  expect(r.code).toBe(0);
  expect(claimed([r.out])).toEqual([]);
  expect(r.out).toContain(RULE);
}, 30_000);

test("hs check --json under a gate of one register rule claims nothing else, and names the rule", () => {
  const { hs } = checked(NARROW, 4);
  const r = hs("check", "--json");
  expect(r.code).toBe(0);
  const strings = said(JSON.parse(r.out));
  expect(claimed(strings)).toEqual([]);
  expect(strings.join("\n")).toContain(RULE);
}, 30_000);

test("hs check under the default gate still names what it judged", () => {
  const { hs } = checked("", 0);
  const r = hs("check");
  expect(r.code).toBe(0);
  const line = r.out.split("\n").filter((l) => /verify/.test(l)).join("\n");
  expect(line).toMatch(/register|lint/);
  expect(line).toContain("ratchets");
}, 30_000);

// ---- a count over a register that is partly unreadable says so

const COUNT = "select count(*) n from item";
function twoSources() {
  const repo = repository({ ".haystack": '[register]\nsources = ["r.md", "s.md"]\n', "r.md": TABLE + row("D-1"), "s.md": TABLE + row("E-1") });
  const ask = (sql: string) => {
    const r = repo.hs("facts", "query", sql, "--json");
    expect(r.code, r.err).toBe(0);
    return JSON.parse(r.out) as { rows: Record<string, unknown>[]; coverage: { missing: boolean; says: string }[] };
  };
  const missing = (sql: string) => ask(sql).coverage.filter((c) => c.missing);
  return { ...repo, ask, missing };
}

test("a count of items with a register source gone names the file and how to restore it", () => {
  const { root, ask, hs } = twoSources();
  expect(ask(COUNT).rows).toEqual([{ n: 2 }]);
  unlinkSync(join(root, "s.md"));
  const restore = /git checkout [0-9a-f]+ -- s\.md/.exec(hs("lint", "--json").out)?.[0];
  expect(restore).toBeDefined();
  const got = ask(COUNT);
  expect(got.rows).toEqual([{ n: 1 }]);
  expect(got.coverage.filter((c) => c.missing).map((c) => c.says).join("\n")).toContain(restore!);
}, 30_000);

test("a source that is there with no rows is not said to be missing", () => {
  const { put, ask, missing } = twoSources();
  put("s.md", TABLE);
  expect(ask(COUNT).rows).toEqual([{ n: 1 }]);
  expect(missing(COUNT)).toEqual([]);
}, 30_000);

test("a question that does not read the register says nothing of its missing source", () => {
  const { root, ask } = twoSources();
  unlinkSync(join(root, "s.md"));
  const got = ask("select path, how from changed");
  expect(got.rows).toEqual([{ path: "s.md", how: "D" }]); // the file is named as a change, which it is
  expect(got.coverage.filter((c) => c.missing)).toEqual([]);
  expect(got.coverage.map((c) => c.says).join("\n")).not.toContain("s.md");
}, 30_000);

// ---- a repository's own report returns what it declares

const GOOD = { verdict: "'run'", file: "'a.test.ts'", took_s: "'1'", runs: "'r1'", commits: "'abc'", why: "''" };
/** `hs repo nightly --json` where the repository's own slow-reds selects these values, in one row or in none. */
function nightly(values: Partial<typeof GOOD>, none = false) {
  const select = Object.entries({ ...GOOD, ...values }).map(([column, v]) => `${v} as ${column}`).join(", ");
  const { hs } = repository({
    ".haystack": `[register]\nsources = ["r.md"]\n\n[report.slow-reds]\ndescription = "ours"\nsql = """select ${select} where $workflow <> '' and $runs > 0 and $seconds > 0${none ? " and 0" : ""}"""\nparams = { workflow = "nightly.yml", runs = 3, seconds = 5 }\n`,
    "r.md": TABLE + row("D-1"),
  });
  return hs("repo", "nightly", "--json");
}

function refused(r: ReturnType<typeof nightly>, column: string, value: RegExp) {
  expect(r.code, `exit 0 with: ${r.out}`).not.toBe(0);
  expect(r.err).toContain("slow-reds");
  expect(r.err).toMatch(new RegExp(`\\b${column}\\b`));
  expect(r.err).toMatch(value);
}

test("an override whose verdict is none of the declared words is refused by name", () => {
  refused(nightly({ verdict: "'invented'" }), "verdict", /invented/);
}, 30_000);

test("an override that returns a number where text is declared is refused by name", () => {
  refused(nightly({ took_s: "7341" }), "took_s", /\b7341\b/);
}, 30_000);

test("an override that returns a null where none is allowed is refused by name", () => {
  refused(nightly({ took_s: "null" }), "took_s", /\bnull\b/i);
}, 30_000);

test("a valid override is taken, with a row or with none", () => {
  const empty = nightly({}, true);
  expect(empty.code, empty.err).toBe(0);
  expect(JSON.parse(empty.out)).toMatchObject({ confirmed: [], cannot_tell: [], runs: [] });
  const one = nightly({});
  expect(one.code, one.err).toBe(0);
  expect(JSON.parse(one.out).runs).toHaveLength(1);
}, 30_000);
