// Reports that feed one another (NS-770, NS-771, NS-772): the exit tests of docs/design/2026-12-23-composable-reports.md, over one fixture: a repository
// with three red nights, two specs with a record of what they read, and one without.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { askedAll, askPlan, report } from "./asking.ts";
import { context } from "./commands/kit.ts";
import { CURRENT, RELATIONS } from "./fact-tables.ts";
import type { TestFile } from "./mirror.ts";
import { sealed } from "./observation.ts";
import { GOLD, PLANS, type GoldName } from "./plans.ts";
import { run } from "./proofs.ts";
import { FACT_TABLES, relationsOf } from "./warehouse.ts";

const HS = new URL("./cli.ts", import.meta.url).pathname;
const T = 'import { expect, test } from "bun:test";\n';
const ATLAS = "# Atlas\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → lamp.test.ts › `lights`\n- `clock` The clock\n  - pin: it ticks → clock.test.ts › `ticks`\n";
let base: string;
let root: string;
const put = (path: string, text: string, at = root) => (mkdirSync(dirname(join(at, path)), { recursive: true }), writeFileSync(join(at, path), text));
const git = (at: string, ...a: string[]) => expect(Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: at, stdin: "ignore" }).exitCode).toBe(0);
const hs = (at: string, ...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, HS, "--root", at, ...a], { cwd: at, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const LIGHTS = JSON.stringify([{ spec: "lamp.test.ts", test: "lights" }]);
const NIGHTLY = { workflow: "nightly.yml", runs: 3, seconds: 5 };

beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "hs-plans-")));
  root = join(base, "one");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  put("r.md", "| id | what | kind | state | capability |\n|---|---|---|---|---|\n| A-1 | it flickers | defect | open | lamp |\n");
  put("atlas.md", ATLAS);
  put(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "atlas.md"\n\n[assess]\ntimings = "times.json"\n');
  put("times.json", '{ "lamp.test.ts": 6 }');
  put("src/lamp.ts", "export const on = true;");
  put("lamp.test.ts", `${T}import { on } from "./src/lamp"; test("lights", () => expect(on).toBe(true));`);
  put("clock.test.ts", `${T}import { on } from "./src/lamp"; test("ticks", () => expect(on).toBe(true));`);
  put("chime.test.ts", `${T}test("chimes", () => {});`);
  git(root, "add", "-A");
  git(root, "commit", "-qm", "A-1: one");
  const red: TestFile = { report: "j", file: "lamp.test.ts", ms: 6000, timed: "suite", cases: [{ name: "lights", status: "failed", ms: 1 }] } as TestFile;
  for (const n of [1, 2, 3]) {
    const at = `2026-12-0${n}T08:00:00Z`;
    mkdirSync(join(root, ".git/haystack/mirror/github/tests"), { recursive: true });
    writeFileSync(join(root, `.git/haystack/mirror/github/tests/${n}-1.json.gz`), gzipSync(JSON.stringify([red])));
    appendFileSync(join(root, ".git/haystack/mirror/github/runs.ndjson"), `${JSON.stringify({ id: n, attempt: 1, workflow: "Nightly", path: ".github/workflows/nightly.yml", event: "schedule", branch: "main", sha: `sha${n}`, conclusion: "failure", created_at: at, started_at: at, completed_at: at, observed_at: "2026-12-20T10:00:00Z", reports: "kept", jobs: [] })}\n`);
  }
  // The same test red here: in the suite, as a pin, and in a landing where it passed alone (NS-942).
  const at = "2026-12-02T08:00:00Z";
  put(".git/haystack/receipts.ndjson", `${JSON.stringify({ run: "run-1", capability: "repo:test", status: "failed", revision: "a", finished_at: at, digest: { failed: [{ spec: "lamp.test.ts", test: "lights" }] } })}\n`);
  put(".git/haystack/readings.ndjson", `${JSON.stringify({ kind: "pin", name: "lamp.test.ts › lights", at: "2026-12-03T09:00:00Z", revision: "a", holds: false, cached: false })}\n`);
  put(".git/haystack/landings/land-1.json", JSON.stringify({ at, trunk: "main", status: "landed", from: "a", head: "b", changes: [], flakes: [{ task: "test", file: "lamp.test.ts", test: "lights", load: 2 }] }));
  await run(root, ["lamp.test.ts", "clock.test.ts"], "r1");
}, 30_000);
afterAll(() => rmSync(base, { recursive: true, force: true }));

test("every plan can be asked: a step takes only from a step before it, by a parameter its report has and a column that one returns", () => {
  for (const [name, steps] of Object.entries(PLANS)) {
    const before = new Map<string, GoldName>();
    for (const [step, s] of Object.entries(steps) as [string, { ask: GoldName; take?: Record<string, { from: string; column: string; where?: Record<string, readonly string[]> }> }][]) {
      for (const [param, t] of Object.entries(s.take ?? {})) {
        const from = before.get(t.from);
        expect(from, `${name}.${step} takes from ${t.from}`).toBeDefined();
        expect(GOLD[s.ask].sql).toContain(`$${param}`);
        expect(relationsOf(GOLD[s.ask].sql).now, "counting lines writes to the file a plan already holds open").not.toContain("file");
        const returns = GOLD[from!].returns as Record<string, unknown>;
        for (const c of [t.column, ...Object.keys(t.where ?? {})]) expect(returns, `${name}.${step}`).toHaveProperty(c);
        for (const [c, may] of Object.entries(t.where ?? {})) expect(returns[c]).toEqual(expect.arrayContaining([...may]));
      }
      before.set(step, s.ask);
    }
  }
});

test("each report returns what it says it returns: its columns, in order, and in each what it may hold", async () => {
  put("src/lamp.ts", "export const on = JSON.parse(\"true\");");
  const ctx = await context(root);
  const files = JSON.stringify(["lamp.test.ts"]);
  const names = Object.keys(GOLD) as GoldName[];
  const answers = (await askedAll(ctx, names.map((n) => report(ctx, n, n === "proves-now" ? { files } : n === "behind-failures" || n === "test-runs" ? { tests: LIGHTS } : {}))))!;
  names.forEach((name, i) => {
    const returns = GOLD[name].returns as Record<string, string | readonly string[]>;
    expect(answers[i]!.columns, name).toEqual(Object.keys(returns));
    expect(answers[i]!.rows.length, name).toBeGreaterThan(0);
    for (const row of answers[i]!.rows) for (const [c, may] of Object.entries(returns)) {
      const v = row[c];
      const fits = typeof may !== "string" ? may.includes(v as string) : v === null ? may.endsWith("?") : typeof v === (may.startsWith("text") ? "string" : "number");
      expect(fits, `${name}.${c} is ${JSON.stringify(v)}, and says ${JSON.stringify(may)}`).toBe(true);
    }
  });
  git(root, "checkout", "-q", ".");
}, 20_000);

test("each relation the plans read says what it is, and no two of its rows have one key", async () => {
  const read = new Set(Object.values(PLANS).flatMap((p) => Object.values(p)).flatMap((s) => { const r = relationsOf(GOLD[s.ask as GoldName].sql); return [...r.history, ...r.now]; }));
  for (const t of read) if (t !== "source") expect(Object.keys(RELATIONS), t).toContain(t);
  put("src/lamp.ts", "export const on = JSON.parse(\"true\");");
  put("atlas.md", ATLAS.replace("it lights", "it lights (A-1)"));
  const ctx = await context(root);
  for (const [name, r] of Object.entries(RELATIONS)) {
    expect([...FACT_TABLES, ...Object.keys(CURRENT)], name).toContain(name as never);
    const key = r.key.map((k) => `coalesce(${k}, '')`).join(" || char(0) || ");
    const [a] = (await askedAll(ctx, [{ sql: `select count(*) n, count(distinct ${key}) keys from ${name}` }]))!;
    expect(a!.rows[0]!.keys, name).toBe(a!.rows[0]!.n);
    if (name !== "ci_poll") expect(a!.rows[0]!.n, name).toBeGreaterThan(0);
  }
  git(root, "checkout", "-q", ".");
}, 20_000);

test("what is behind a failed test counts every record of it before the time asked about, each once (NS-942)", async () => {
  const ctx = await context(root);
  const ask = async (before: string) => (await askPlan(ctx, "behind", { tests: LIGHTS, before }))!.known.rows.filter((r) => r.part === "before").map((r) => [r.times, r.says, r.at]);
  // Three nights, the suite here, the pin here, and a landing.
  expect(await ask("2027-01-01")).toEqual([[6, "here", "2026-12-03T09:00:00Z"]]);
  expect(await ask("2026-12-01T12:00:00Z")).toEqual([[1, "in CI", "2026-12-01T08:00:00Z"]]);
  expect(await ask("2026-11-01")).toEqual([]);
}, 20_000);

test("two worktrees of one commit, one with another pin: the nights are the same, and each says what its own files prove now", async () => {
  const two = join(base, "two");
  git(root, "worktree", "add", "-q", "--detach", two);
  put("atlas.md", ATLAS.replace("it lights", "it is never dark"), two);
  const [here, there] = [(await askPlan(await context(root), "nightly", NIGHTLY))!, (await askPlan(await context(two), "nightly", NIGHTLY))!];
  expect(here.reds.rows[0]).toMatchObject({ verdict: "confirmed", file: "lamp.test.ts", runs: "3-1 2-1 1-1" });
  expect(there.reds).toEqual(here.reds);
  expect(here.reds.coverage.every((c) => c.scope === "history")).toBe(true);
  expect([here, there].map((a) => a.proves.rows.map((r) => r.claim))).toEqual([["it lights"], ["it is never dark"]]);
  expect(there.proves.coverage[0]).toMatchObject({ scope: "checkout", missing: false, says: expect.stringMatching(/^current state: .*\+dirty$/) });
  git(root, "worktree", "remove", "--force", two);
}, 20_000);

test("a provider that cannot be read is told from one that has nothing to say, through both plans", async () => {
  const three = join(base, "three");
  cpSync(root, three, { recursive: true });
  const provide = (name: string, pins: string) => put(`${name}.sh`, `printf '{"schema":1,"revision":"%s","pins":[${pins}],"items":[]}' "$(git rev-parse HEAD)"\n`, three);
  const declare = (...names: string[]) => put(".haystack", `${readFileSync(join(root, ".haystack"), "utf8")}${names.map((n) => `\n[provider.${n}]\ncommand = "sh ${n}.sh"\ninputs = ["${n}.sh"]\n`).join("")}`, three);
  provide("empty", "");
  declare("empty");
  git(three, "add", "-A");
  git(three, "commit", "-qm", "two");
  expect(hs(three, "facts", "pin", "--ids").code).toBe(0); // a person's question runs it
  put("src/lamp.ts", "export const on = JSON.parse(\"true\");", three);
  const missing = async () => {
    const ctx = sealed(await context(three));
    const [n, s] = [(await askPlan(ctx, "nightly", NIGHTLY))!, (await askPlan(ctx, "at-stake"))!];
    expect(n.proves.rows).toHaveLength(1);
    expect(s.proves.rows).toHaveLength(2);
    return [n.proves, s.proves].map((p) => p.coverage.filter((c) => c.of === "provider" && c.missing).map((c) => c.says));
  };
  expect(await missing()).toEqual([[], []]);
  // Beside one that has answered: it does not speak for the other.
  provide("silent", "");
  declare("empty", "silent");
  const says = [expect.stringContaining("provider silent has no accepted result yet")];
  expect(await missing()).toEqual([says, says] as never);
}, 30_000);

test("one night's results lost: the words and --json name the same run, and a step with nothing to ask about is not asked", async () => {
  const four = join(base, "four");
  cpSync(root, four, { recursive: true });
  rmSync(join(four, ".git/haystack/facts.db"), { force: true });
  const log = join(four, ".git/haystack/mirror/github/runs.ndjson");
  writeFileSync(log, readFileSync(log, "utf8").split("\n").map((l) => (l.includes('"id":2,') ? l.replace('"reports":"kept"', '"reports":"expired"') : l)).join("\n"));
  rmSync(join(four, ".git/haystack/mirror/github/tests/2-1.json.gz"));
  const words = hs(four, "repo", "nightly").out;
  const json = JSON.parse(hs(four, "repo", "nightly", "--json").out);
  expect(json.cannot_tell).toMatchObject([{ file: "lamp.test.ts", why: "no results of 2-1" }]);
  expect(words).toContain(`  lamp.test.ts  ${json.cannot_tell[0].took_s} s · no results of 2-1\n      proves now  lamp: it lights (open: A-1)\n`);
  const gap = "1 of them kept no test results, so a failing test there is not seen";
  expect(json.coverage.filter((c: { missing: boolean }) => c.missing)).toEqual([{ scope: "history", of: "ci", missing: true, says: gap }]);
  expect(words).toContain(`  · ${gap}`);
  // Nothing takes a minute, so there is no file to ask about, and no word on this checkout.
  const quick = (await askPlan(await context(four), "nightly", { ...NIGHTLY, seconds: 60 }))!;
  expect(quick.proves).toEqual({ asked: false, rows: [], coverage: [] });
}, 20_000);

test("a plan refuses what none of its reports takes, and a repository's own report that lost a column the next step reads", async () => {
  const ctx = await context(root);
  await expect(askPlan(ctx, "nightly", { nights: 3 })).rejects.toThrow("the plan nightly takes no nights");
  const own = { ...ctx, config: { ...ctx.config, report: { reached: { sql: "select path as file from changed" } } }, revision: ctx.revision };
  await expect(askPlan(own, "at-stake")).rejects.toThrow("the report reached, as this repository has it, returns no spec");
});

test("hs repo at-stake says what my changes reach, what that proves, what no record can say, and what to run", () => {
  expect(hs(root, "repo", "at-stake")).toMatchObject({ code: 0, out: "at stake  nothing is changed since the trunk\n" });
  put("src/lamp.ts", "export const on = JSON.parse(\"true\");");
  put("new.test.ts", `${T}test("new", () => {});`);
  put("notes.txt", "");
  const { out } = hs(root, "repo", "at-stake");
  expect(out).toBe(`at stake  3 files changed since the trunk
  specs    3 must run
           clock.test.ts  reads src/lamp.ts
           lamp.test.ts  reads src/lamp.ts
           new.test.ts  changed
  claims   2 rest on those specs · clock 1 · lamp 1
  unread   no recorded spec reads 1 of them
           notes.txt
  run      hs repo at-stake --ids | hs proofs run -
`);
  const ids = hs(root, "repo", "at-stake", "--ids").out;
  expect(ids).toBe("clock.test.ts\nlamp.test.ts\nnew.test.ts\n");
  const json = JSON.parse(hs(root, "repo", "at-stake", "--json").out);
  expect(json).toMatchObject({ schema: 1, must_run: ids.trim().split("\n"), changed: [{ path: "new.test.ts" }, { path: "notes.txt" }, { path: "src/lamp.ts", specs: 2 }] });
  // What it says to run, run: then nothing must.
  const ran = Bun.spawnSync(["sh", "-c", `"$0" "$1" --root . repo at-stake --ids | "$0" "$1" --root . proofs run -`, process.execPath, HS], { cwd: root });
  expect(ran.exitCode, ran.stderr.toString()).toBe(0);
  expect(hs(root, "repo", "at-stake").out).toContain("  specs    0 must run · 3 proved as the files are now\n");
  expect(hs(root, "repo", "at-stake", "lamp").code).toBe(2);
  rmSync(join(root, "new.test.ts"));
  rmSync(join(root, "notes.txt"));
  git(root, "checkout", "-q", ".");
}, 60_000);

test("hs repo at-stake and hs assess name the same specs to run, one with no record among them, and hs ci gives the command that shows them (NS-849)", () => {
  const five = join(base, "five");
  cpSync(root, five, { recursive: true });
  git(five, "checkout", "-q", ".");
  git(five, "clean", "-qfd");
  put("bell.test.ts", `${T}import { on } from "./src/lamp"; test("rings", () => expect(on).toBeDefined());`, five);
  put("atlas.md", `${ATLAS}- \`bell\` The bell\n  - pin: it rings → bell.test.ts › \`rings\`\n`, five);
  git(five, "add", "-A");
  git(five, "commit", "-qm", "two");
  put("src/lamp.ts", "export const on = Number(\"1\") > 0;", five); // `!!1` would compile to the code they passed on
  const ids = (...a: string[]) => hs(five, ...a, "--ids").out.trim().split("\n").sort();
  expect(ids("repo", "at-stake")).toEqual(["bell.test.ts", "clock.test.ts", "lamp.test.ts"]);
  expect(ids("assess", "--base", "HEAD")).toEqual(ids("repo", "at-stake"));
  const { out } = hs(five, "repo", "at-stake");
  expect(out).toContain("3 must run · 1 of them reached by import, with no whole record of what they read");
  expect(out).toContain("bell.test.ts  by import\n");
  expect(out).toContain("· Judged by what 2 specs read when they last ran, and by the imports of 1 with no whole record.");
}, 20_000);
