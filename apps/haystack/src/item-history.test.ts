// NS-680: what happened to a register item where the register comes through a provider, joined to commits, CI and kept numbers.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { context } from "./commands/kit.ts";
import { current } from "./current.ts";
import { ask, REPORTS } from "./fact-reports.ts";
import { dayEnds, numbersIn, providedVersions, refreshRegister, registerMirror, spanning } from "./item-history.ts";
import { warehouse, warehousePath } from "./warehouse.ts";

const top = realpathSync(mkdtempSync(join(tmpdir(), "hs-items-")));
const root = join(top, "repo");
afterAll(() => rmSync(top, { recursive: true, force: true }));
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const git = (at: string, env: Record<string, string>, ...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: at, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (r.exitCode) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const items = (...list: [id: string, what: string, state: string][]) => put("reg.json", JSON.stringify(list.map(([id, what, state]) => ({ id, what, state, kind: "defect", pri: "P1", capability: "lamp" }))));
/** A commit on day n of December at 23:30, five hours west: the next day already in UTC, as CI says it. */
const commit = (n: number, subject: string) => {
  git(root, {}, "add", "-A");
  const at = `2026-12-0${n}T23:30:00-05:00`;
  git(root, { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }, "commit", "-qm", subject);
  return git(root, {}, "rev-parse", "HEAD");
};
// The provider: it says what reg.json holds, and leaves a file behind it, as a generator would.
const PROVIDER = `const r = JSON.parse(await Bun.file("reg.json").text());
await Bun.write("left.txt", "x");
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
console.log(JSON.stringify({ schema: 1, revision, items: r, capabilities: [{ id: "lamp", title: "Lamp" }], pins: [{ id: "X-1", capability: "lamp", claim: "it lights, as X-2 asks", holds: true, proofs: [{ file: "lamp.test.ts", test: "lights" }] }] }));
`;
const CONFIG = '[register]\nsources = ["provider:own"]\n\n[atlas]\nsource = "provider:own"\n\n[provider.own]\ncommand = "bun provider.ts"\ninputs = ["reg.json", "provider.ts"]\n\n[facts]\nnumbers = ["timings.json"]\n';
const sha: string[] = [];
const nth = (n: number) => sha[n]!;
const kept = () => providedVersions(root, "own").map((v) => ({ sha: v.sha, changed: v.changed.map((r) => `${r.id} ${r.state} ${r.what}`), gone: v.gone }));

beforeAll(async () => {
  mkdirSync(root);
  git(root, {}, "init", "-q", "-b", "main");
  put(".haystack", CONFIG);
  put("provider.ts", PROVIDER);
  put("timings.json", '{"files": {"lamp.test.ts": 1000, "old.test.ts": 5}}');
  items(["X-1", "the lamp flickers", "open"]);
  sha[1] = commit(1, "Start");
  put("reg.json", "not json");
  sha[2] = commit(2, "The register, broken");
  put("timings.json", '{"files": {"lamp.test.ts": 4000}}');
  items(["X-1", "the lamp flickers", "closed"], ["X-2", "a second lamp", "open"]);
  sha[3] = commit(3, "X-1: steady the lamp (not XX-1, nor X-11)");
  items(["X-1", "the lamp flickers", "closed"], ["X-2", "a second lamp, lit", "open"]);
  sha[4] = commit(4, "X-2 reworded");
  items(["X-2", "a second lamp, lit", "open"], ["X-1", "the lamp flickers", "open"]);
  sha[5] = commit(5, "X-1 again");
  put("README.md", "of no concern to the register");
  sha[6] = commit(6, "Read me");
}, 60_000);

test("a provider that fails once at a commit is asked again before the commit is written off", async () => {
  const at = join(top, "once");
  Bun.spawnSync(["git", "clone", "-q", root, at], { stdin: "ignore" });
  // It fails the first time it is run anywhere: the mark is outside the checkout.
  writeFileSync(join(at, ".haystack"), CONFIG.replace('command = "bun provider.ts"', `command = "if [ -e ${join(top, "ran")} ]; then bun provider.ts; else touch ${join(top, "ran")}; exit 1; fi"`));
  const { config } = await context(at);
  expect((await refreshRegister(at, config, { commits: 1 })).lines).toEqual([expect.stringMatching(/^own: read the register at 1 commit in \d+ s; 1 are kept/)]);
}, 20_000);

test("where many commit, the last commit of each day is read, and a version that stands for several says so (NS-1006)", async () => {
  const at = (sha: string, when: string) => ({ sha, at: when, subject: `did ${sha}` });
  // A day is UTC's, as in the tables: half past eight in the evening in New York is the next one.
  const log = [at("a1", "2026-12-01T09:00:00Z"), at("a2", "2026-12-01T19:00:00-05:00"), at("b1", "2026-12-02T10:00:00Z"), at("c1", "2026-12-03T10:00:00Z"), at("c2", "2026-12-03T11:00:00Z")];
  expect(dayEnds(log).map((c) => c.sha)).toEqual(["a1", "b1", "c2"]);
  expect(spanning(log, (s) => ["a1", "b1", "c1", "c2"].includes(s), new Set()).map((c) => c.subject)).toEqual(["did a1", "one of 2 commits since a1", "did c1", "did c2"]);
  // One that gave no register is no candidate.
  expect(spanning(log, (s) => ["a1", "b1"].includes(s), new Set(["a2"])).map((c) => c.subject)).toEqual(["did a1", "did b1"]);

  // Read by day first, then finely: what stood for several is told apart, and nothing is said twice.
  const clone = join(top, "daily");
  Bun.spawnSync(["git", "clone", "-q", root, clone], { stdin: "ignore" });
  const { config } = await context(clone);
  const said = () => providedVersions(clone, "own").map((v) => [v.sha, v.subject, v.changed.map((r) => `${r.id} ${r.state}`)]);
  await refreshRegister(clone, config, { commits: 1 });
  await refreshRegister(clone, config, { days: 9999 });
  expect(said().map((v) => v[0])).toEqual([nth(1), nth(3), nth(4), nth(5)]);
  expect((await refreshRegister(clone, config, { days: 9999 })).lines).toEqual(["own: the last commit of each of 5 days that could change the register is here already"]);
}, 60_000);

test("setup is run again at each day's commit, and before a commit is written off (NS-1006)", async () => {
  // Setup makes a file the provider wants, which suits only the commit it was made at and which git ignores, so it stays when hs moves on.
  // At the first commit it cannot be run at all: that one gives no register, and the others do.
  put("../setup.sh", `[ "$(git rev-parse HEAD)" != ${nth(1)} ] && git rev-parse HEAD > made.txt`);
  put("../own.sh", `[ "$(cat made.txt)" = "$(git rev-parse HEAD)" ] && bun provider.ts`);
  for (const [name, reach] of [["days", { days: 9999 }], ["commits", { commits: 10 }]] as const) {
    const at = join(top, `setup-${name}`);
    Bun.spawnSync(["git", "clone", "-q", root, at], { stdin: "ignore" });
    mkdirSync(join(at, ".git/info"), { recursive: true });
    writeFileSync(join(at, ".git/info/exclude"), "made.txt\n");
    writeFileSync(join(at, ".haystack"), `${CONFIG.replace("bun provider.ts", `sh ${top}/own.sh`)}\n[adopt]\nprovider = "own"\noracle = "true"\nsetup = "sh ${top}/setup.sh"\n`);
    const { config } = await context(at);
    expect(await refreshRegister(at, config, reach)).toMatchObject({ ok: true });
    expect(providedVersions(at, "own").map((v) => v.sha)).toEqual([nth(3), nth(4), nth(5)]);
  }
}, 60_000);

test("hs --root . links into a throwaway worktree what is here, not what is beside the worktree (NS-1006)", () => {
  const at = join(top, "dot");
  Bun.spawnSync(["git", "clone", "-q", root, at], { stdin: "ignore" });
  mkdirSync(join(at, "kept"));
  writeFileSync(join(at, "kept/word"), "x");
  writeFileSync(join(at, ".haystack"), `${CONFIG}\n[adopt]\nprovider = "own"\noracle = "true"\nlink = ["kept"]\nsetup = "cat kept/word"\n`);
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", ".", "facts", "refresh", "register", "--commits", "1"], { cwd: at, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  expect(p.stdout.toString()).toMatch(/^own: read the register at 1 commit in /);
}, 30_000);

test("the provider is asked what its register was at each commit that could have changed it, and only what changed is kept (NS-680)", async () => {
  const { config } = await context(root);
  const first = await refreshRegister(root, config, { commits: 2 });
  expect(first).toMatchObject({ ok: true });
  expect(first.lines[0]).toMatch(/^own: read the register at 2 commits in \d+ s; 2 are kept, 2026-12-04 to 2026-12-05$/);
  expect(kept()).toEqual([
    { sha: nth(4), changed: ["X-1 closed the lamp flickers", "X-2 open a second lamp, lit"], gone: [] },
    { sha: nth(5), changed: ["X-1 open the lamp flickers"], gone: [] },
  ]);
  // Older ones join in front: what the first said whole becomes what it changed. The commit that broke the register is named and passed over.
  const more = await refreshRegister(root, config, { commits: 10 });
  expect(more.lines[1]).toBe(`own: it gave no register at 1 of them (first ${sha[2]!.slice(0, 9)}); they are not asked again`);
  const whole = [
    { sha: nth(1), changed: ["X-1 open the lamp flickers"], gone: [] },
    { sha: nth(3), changed: ["X-1 closed the lamp flickers", "X-2 open a second lamp"], gone: [] },
    { sha: nth(4), changed: ["X-2 open a second lamp, lit"], gone: [] },
    { sha: nth(5), changed: ["X-1 open the lamp flickers"], gone: [] },
  ];
  expect(kept()).toEqual(whole);
  expect((await refreshRegister(root, config, { commits: 10 })).lines).toEqual(["own: the newest 5 commits that could change the register are here already"]);
  rmSync(registerMirror(root, "own")!);
  await refreshRegister(root, config, { commits: 10 });
  expect(kept()).toEqual(whole);
  // Nothing is left in the repository.
  expect(git(root, {}, "worktree", "list").split("\n")).toHaveLength(1);
  expect(git(root, {}, "status", "--porcelain")).toBe("");
}, 60_000);

const question = async (name: string, params = {}) => {
  const ctx = await context(root);
  (await warehouse(root, ctx.config))!.close();
  const { sql, params: usual } = REPORTS[name]!;
  const now = await current(ctx, sql);
  return ask(warehousePath(root)!, sql, { ...usual, ...params }, now.fill).rows;
};

test("one item from first to last, what broke it, what it costs and which numbers it moved are each one question", async () => {
  const mirror = join(root, ".git/haystack/mirror/github");
  mkdirSync(join(mirror, "tests"), { recursive: true });
  // Green before X-1's second commit and red after it, by the clock and not by how each time is written: that commit is 2026-12-06T04:30Z.
  for (const [n, at, commit, failed, ms] of [[1, "2026-12-04T05:00:00Z", 3, false, 1000], [2, "2026-12-06T04:00:00Z", 4, false, 1000], [3, "2026-12-06T05:00:00Z", 5, true, 9000], [4, "2026-12-07T05:00:00Z", 6, true, 9000]] as const) {
    writeFileSync(join(mirror, "tests", `${n}-1.json.gz`), gzipSync(JSON.stringify([{ report: "j", file: "lamp.test.ts", ms, cases: [{ name: "lights", status: failed ? "failed" : "passed", ms }] }])));
    appendFileSync(join(mirror, "runs.ndjson"), `${JSON.stringify({ id: n, attempt: 1, workflow: "nightly", path: ".github/workflows/nightly.yml", event: "schedule", branch: "main", sha: nth(commit), conclusion: failed ? "failure" : "success", created_at: at, started_at: null, completed_at: at, observed_at: at, reports: "kept", jobs: [] })}\n`);
  }
  const [s1, s3, s5, s6] = [1, 3, 5, 6].map((n) => sha[n]!.slice(0, 9));
  expect(await question("item", { id: "X-1" })).toEqual([
    { at: "2026-12-02 04:30", what: "there when the kept history begins", says: "the lamp flickers", sha: s1 },
    { at: "2026-12-04 04:30", what: "commit", says: "X-1: steady the lamp (not XX-1, nor X-11)", sha: s3 },
    { at: "2026-12-04 04:30", what: "open → closed", says: "the lamp flickers", sha: s3 },
    { at: "2026-12-06 04:30", what: "commit", says: "X-1 again", sha: s5 },
    { at: "2026-12-06 04:30", what: "closed → open", says: "the lamp flickers", sha: s5 },
    { at: "2026-12-06 05:00", what: "red in CI", says: "lamp.test.ts (1 failed, nightly)", sha: s5 },
    { at: "2026-12-07 05:00", what: "red in CI", says: "lamp.test.ts (1 failed, nightly)", sha: s6 },
    { at: "now", what: "is open P1", says: "the lamp flickers", sha: null },
    { at: "now", what: "now must run here", says: "lamp.test.ts › lights", sha: null },
  ]);
  // X-1 by its own pin, X-2 because the pin's claim names it.
  const broken = { spec: "lamp.test.ts", red_since: "2026-12-06", red_runs: 2, first_red: s5, last_green: sha[4]!.slice(0, 9), landed_between: "X-1" };
  expect(await question("broken-items")).toEqual([{ item: "X-1", state: "P1 open", ...broken }, { item: "X-2", state: "P1 open", ...broken }]);
  expect(await question("item-times", { recent: 2 })).toEqual(["X-1", "X-2"].map((item) => ({ item, specs: 1, now_s: 9, before_s: 1, spec: "lamp.test.ts" })));
  expect(await question("numbers-moved", { days: 3650 })).toEqual([{ item: "X-1", file: "timings.json", name: "files.lamp.test.ts", was: 1000, now: 4000, times: 4, at: "2026-12-04", sha: s3 }]);
});

test("commits and numbers are read once: what is new is added, and a history that was rewritten is read again", async () => {
  const all = async () => {
    const db = (await warehouse(root, (await context(root)).config))!;
    try {
      return { commits: db.query("select item, subject from item_commit order by at").values(), numbers: db.query("select name, was, value from number_event order by at, name").values() };
    } finally {
      db.close();
    }
  };
  const numbers = [["files.lamp.test.ts", null, 1000], ["files.old.test.ts", null, 5], ["files.lamp.test.ts", 1000, 4000], ["files.old.test.ts", 5, null]];
  const commits = [["X-1", "X-1: steady the lamp (not XX-1, nor X-11)"], ["X-2", "X-2 reworded"], ["X-1", "X-1 again"]];
  // XX-1 and X-11 are written like items, so they are kept as well: a question joins them to the items there are.
  const near = (rows: unknown[][]) => rows.filter(([id]) => id !== "XX-1" && id !== "X-11");
  let got = await all();
  expect([near(got.commits), got.numbers]).toEqual([commits, numbers]);
  put("timings.json", '{"files": {"lamp.test.ts": {"value": 3000}}}');
  commit(7, "X-2 quicker");
  got = await all();
  expect([near(got.commits), got.numbers]).toEqual([[...commits, ["X-2", "X-2 quicker"]], [...numbers, ["files.lamp.test.ts", 4000, 3000]]]);
  git(root, {}, "reset", "-q", "--hard", "HEAD~1");
  git(root, {}, "commit", "-q", "--allow-empty", "--amend", "-m", "Read me again");
  got = await all();
  expect([near(got.commits), got.numbers]).toEqual([commits, numbers]);
});

test("a partial clone fetches nothing for it: only the versions it holds are read", async () => {
  git(root, {}, "config", "uploadpack.allowFilter", "true");
  const thin = join(top, "thin");
  git(top, {}, "clone", "-q", "--filter=blob:none", `file://${root}`, thin);
  const packs = () => readdirSync(join(thin, ".git/objects/pack")).sort();
  const before = packs();
  const db = (await warehouse(thin, (await context(root)).config))!;
  expect(db.query("select name, value from number_event").values()).toEqual([["files.lamp.test.ts", 4000]]);
  db.close();
  expect(packs()).toEqual(before);
});

test("how many pins each capability has is kept from the feature map's first commit, and read once (NS-652)", async () => {
  const at = join(top, "map");
  mkdirSync(at, { recursive: true });
  git(at, {}, "init", "-q", "-b", "main");
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
  const save = (ago: number, map: string, state: string) => {
    writeFileSync(join(at, "atlas.md"), `## I. Room\n\n${map}`);
    writeFileSync(join(at, "r.md"), `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| X-1 | a | feature | ${state} | P1 | lamp |\n| X-2 | b | feature | ${state} | P1 | clock |\n`);
    git(at, {}, "add", "-A");
    git(at, { GIT_AUTHOR_DATE: day(ago), GIT_COMMITTER_DATE: day(ago) }, "commit", "-q", "-m", "map");
  };
  const pin = (n: number) => `  - pin: claim ${n} → a.test.ts › claim ${n}\n`;
  save(60, `- \`lamp\` Lamp\n${pin(1)}- \`clock\` Clock\n`, "open");
  save(5, `- \`lamp\` Lamp\n${pin(1)}${pin(2)}- \`clock\` Clock\n`, "closed");
  const config = { atlas: { source: "atlas.md" }, register: { sources: ["r.md"] } };
  const rows = async () => {
    const db = (await warehouse(at, config))!;
    try {
      return db.query("select capability, was, pins from pin_event order by at, capability").values();
    } finally {
      db.close();
    }
  };
  const first = [["clock", null, 0], ["lamp", null, 1], ["lamp", 1, 2]];
  expect(await rows()).toEqual(first);
  writeFileSync(join(at, ".haystack"), '[register]\nsources = ["r.md"]\n[atlas]\nsource = "atlas.md"\n');
  const p = Bun.spawnSync(["bun", join(import.meta.dir, "cli.ts"), "facts", "report", "pins-kept-up", "--json"], { cwd: at, stdout: "pipe", stderr: "pipe" });
  expect(JSON.parse(p.stdout.toString()).rows).toEqual([
    { capability: "(all)", pins_then: 1, pins_now: 2, gained: 1, closed: 2, behind: 1 },
    { capability: "clock", pins_then: 0, pins_now: 0, gained: 0, closed: 1, behind: 1 },
    { capability: "lamp", pins_then: 1, pins_now: 2, gained: 1, closed: 1, behind: 0 },
  ]);
  save(1, `- \`lamp\` Lamp\n${pin(1)}${pin(2)}`, "closed");
  expect(await rows()).toEqual([...first, ["clock", 0, null]]);
});

test("numbers are named by their path, and a register kept in files has nothing to refresh", async () => {
  expect([...numbersIn({ value: 3, a: { value: 1, direction: "min" }, b: { c: 2, list: [9] } })]).toEqual([["", 3], ["a", 1], ["b.c", 2]]);
  expect((await refreshRegister(root, { register: { sources: ["r.md"] } })).lines[0]).toContain("nothing to refresh");
  expect(existsSync(join(root, "left.txt"))).toBe(false);
  expect(readFileSync(join(root, ".haystack"), "utf8")).toBe(CONFIG);
});
