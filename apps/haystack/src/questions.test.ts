// NS-418: every line in docs/haystack/questions.md runs on a fixture repository. The lines are read from the doc, not
// copied here, so the doc and this test cannot drift: a new row without a case below fails.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { newLane } from "./lanes.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "bin", "hs");
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const commit = (cwd: string, file: string) => {
  writeFileSync(join(cwd, file), file);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
};

// ---- the doc: every backticked line in a "One line" column
type Row = { n: number; question: string; lines: string[] };
const doc = readFileSync(join(REPO, "docs/haystack/questions.md"), "utf8");
const rows: Row[] = [];
for (const l of doc.split("\n")) {
  const cells = l.split(/(?<!\\)\|/).map((c) => c.trim());
  const n = Number(cells[1]);
  if (cells.length < 6 || !Number.isInteger(n) || n < 1) continue;
  const lines: string[] = [];
  for (const m of cells[3]!.matchAll(/`([^`]+)`/g)) {
    const t = m[1]!;
    if (t.startsWith("hs ")) lines.push(t);
    else if (lines.length) lines.push(lines[lines.length - 1]!.replace(/(["'])[^"']*\1\s*$/, t)); // a bare argument: the same line with another selector
  }
  rows.push({ n, question: cells[2]!, lines });
}

// ---- words that differ in the fixture (IDs, a stream, a ratchet), applied to the line before it runs
const SWAPS: [string, string][] = [
  ["NS-362 NS-363 NS-364", "T-1 T-2 T-3"],
  ["NS-362", "T-1"],
  ["hs ratchets NAME --trend", "hs ratchets widgets --trend"],
  ["--what …", "--what 'a brand new thing' --capability parser"],
];
// ---- lines that cannot run on a fixture as written, each with its reason
const CANNOT: Record<string, string> = {
  "hs stats attention": "reads remote state (open pull requests and issues); Tier-0 tests never use the network",
};

const split = (s: string) => [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
let root = "";
const hs = (line: string) => {
  let t = line;
  for (const [a, b] of SWAPS) t = t.replace(a, b);
  const args = split(t).slice(1);
  const r = Bun.spawnSync(["bun", CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const json = (line: string) => {
  const r = hs(`${line} --json`);
  expect(r.code, r.err).toBe(0);
  return JSON.parse(r.out);
};
const used = new Set<string>();
const lineOf = (n: number, i = 0) => {
  used.add(`${n}.${i}`);
  return rows.find((r) => r.n === n)!.lines[i]!;
};

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-questions-")));
  sh(root, "init", "--quiet", "-b", "main");
  mkdirSync(join(root, "docs"));
  mkdirSync(join(root, "ratchets"));
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "tests/w.test.ts"), 'import { test } from "bun:test";\ntest("widgets work", () => {});\n');
  writeFileSync(
    join(root, ".haystack"),
    [
      '[register]\nsources = ["docs/register.md"]\ncensus = "ratchets/identities.json"\n',
      '[atlas]\nsource = "docs/atlas.md"\n',
      '[stream.landing]\nwhere = "capability = landing"\n',
      '[stream.parsing]\nwhere = "capability = parser"\n',
      '[support.test]\ncommand = "true"\npermissions = ["repository:read"]\n',
      '[gate.land]\nrequires = ["repo:test"]\n',
      '[ratchet.widgets]\ndescription = "widgets"\ncommand = "echo 3"\nbaseline = "ratchets/widgets.json"\ncompare = "nondecreasing"\n',
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(root, "docs/atlas.md"),
    "# Atlas\n\n## Product\n\n### Parts\n\n- `parser` the parser\n  - pin: widgets work → tests/w.test.ts › widgets work\n- `landing` the landing queue\n",
  );
  writeFileSync(
    join(root, "docs/register.md"),
    [
      "# Register",
      "",
      "| id | what | kind | state | pri | capability | owner |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| T-1 | parse a thing for Kyrie (issue #8) #alpha | requirement | open | P1 | parser | agent |",
      "| T-2 | report a thing (issue #8) | defect | open | P0 | landing | human |",
      "| T-3 | landing queue run needs a person | requirement | open | P1 | landing | human |",
      "| T-4 | a late wish | requirement | active | P3 | parser | agent |",
      "| T-5 | a loose end | defect | open | P2 |  |  |",
      "| T-6 | held back | requirement | held | P2 | parser | agent |",
      "",
    ].join("\n"),
  );
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  Bun.spawnSync(["bun", CLI, "--root", root, "ratchets", "--update"], { cwd: root });
  Bun.spawnSync(["bun", CLI, "--root", root, "lint", "--update"], { cwd: root });
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "baselines");
  Bun.spawnSync(["bun", CLI, "--root", root, "note", "-m", "friction nobody has triaged"], { cwd: root });

  const ctx: RunContext = { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
  commit((await newLane(root, "L-1", { item: "T-2" })).path, "a.txt");
  await land(ctx, ["L-1"]);
  commit((await newLane(root, "L-2", { item: "T-3" })).path, "b.txt");
}, 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the doc lists twenty-one questions, each with a line, and every line is run or allow-listed with a reason", () => {
  expect(rows.map((r) => r.n).sort((a, b) => a - b)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
  for (const r of rows) expect(r.lines.length, `question ${r.n} has no backticked hs line`).toBeGreaterThan(0);
  for (const k of Object.keys(CANNOT)) expect(rows.some((r) => r.lines.includes(k)), `allow-list entry "${k}" is not in the doc`).toBe(true);
  for (const v of Object.values(CANNOT)) expect(v.length).toBeGreaterThan(10);
});

test("questions.md: where things stand: states, open work by priority, urgent, streams, one stream or none, what needs a person, what is next", () => {
  expect(json(lineOf(1))).toMatchObject({ by: ["state"] });
  const states = Object.fromEntries((json(lineOf(1)).counts as { key: { state: string }; n: number }[]).map((c) => [c.key.state, c.n]));
  expect(states).toEqual({ open: 3, active: 1, held: 1, closed: 1 });
  const pri = Object.fromEntries((json(lineOf(2)).counts as { key: { pri: string }; n: number }[]).map((c) => [c.key.pri, c.n]));
  expect(pri).toEqual({ P1: 2, P2: 1, P3: 1 });
  const urgent = hs(lineOf(3));
  expect(urgent.code, urgent.err).toBe(0);
  expect(urgent.out).toContain("T-1");
  expect(urgent.out).toContain("T-3");
  expect(urgent.out).not.toContain("T-2");
  expect(urgent.out).not.toContain("T-4");
  const streams = hs(lineOf(4));
  expect(streams.code, streams.err).toBe(0);
  expect(streams.out).toContain("landing");
  expect(streams.out).toContain("parsing");
  const inLanding = hs(lineOf(5, 0));
  expect(inLanding.code, inLanding.err).toBe(0);
  expect(inLanding.out).toContain("T-3");
  expect(inLanding.out).not.toContain("T-1");
  const unsorted = hs(lineOf(5, 1));
  expect(unsorted.code, unsorted.err).toBe(0);
  expect(unsorted.out).toContain("T-5");
  expect(unsorted.out).not.toContain("T-3");
  expect(CANNOT[lineOf(6, 0)]).toBeDefined();
  const mine = hs(lineOf(6, 1));
  expect(mine.code, mine.err).toBe(0);
  expect(mine.out).toContain("T-3");
  expect(mine.out).not.toContain("T-2");
  for (const l of [lineOf(7, 0), lineOf(7, 1)]) {
    const r = hs(l);
    expect(r.code, `${l}: ${r.err}`).toBe(0);
    expect(r.out).toContain("T-");
  }
});

test("questions.md: tracing: an issue number, a word, a few items, history, a look-alike, the next ID and the capabilities", () => {
  const issue = hs(lineOf(8));
  expect(issue.code, issue.err).toBe(0);
  expect(issue.out).toMatch(/closed\s+1/);
  expect(issue.out).toMatch(/open\s+1/);
  expect(issue.out).toContain("2 items");
  const word = hs(lineOf(9));
  expect(word.out).toContain("T-1");
  expect(word.out).not.toContain("T-2");
  const show = hs(lineOf(10));
  expect(show.code, show.err).toBe(0);
  for (const id of ["T-1", "T-2", "T-3"]) expect(show.out).toContain(id);
  const hist = hs(lineOf(11));
  expect(hist.code, hist.err).toBe(0);
  expect(hist.out).toContain("T-1");
  const similar = hs(lineOf(12));
  expect(similar.code, similar.err).toBe(0);
  expect(similar.out).toContain("T-3");
  const add = hs(lineOf(13, 0));
  expect(add.code, add.err).toBe(0);
  expect(add.out).toContain("add T-7");
  const caps = hs(lineOf(13, 1));
  expect(caps.code, caps.err).toBe(0);
  expect(caps.out).toContain("parser");
  expect(caps.out).toContain("landing");
});

test("questions.md: flow: lanes, what landed, what waits, untriaged notes, tidy, how old and how fast", () => {
  const lanes = hs(lineOf(14));
  expect(lanes.code, lanes.err).toBe(0);
  expect(lanes.out).toContain("L-1");
  expect(lanes.out).toContain("L-2");
  expect(lanes.out).toContain("done: item closed");
  const landed = hs(lineOf(15));
  expect(landed.code, landed.err).toBe(0);
  expect(landed.out).toContain("closed: T-2");
  const queue = hs(lineOf(16));
  expect(queue.code, queue.err).toBe(0);
  const notes = hs(lineOf(17));
  expect(notes.code, notes.err).toBe(0);
  expect(notes.out).toContain("friction nobody has triaged");
  const tidy = hs(lineOf(18));
  expect(tidy.code, tidy.err).toBe(0);
  expect(tidy.out).toContain("T-5");
  const old = hs(lineOf(21));
  expect(old.code, old.err).toBe(0);
  expect(old.out).toContain("half the open items are at least");
  const ages = hs(lineOf(21, 1));
  expect(ages.code, ages.err).toBe(0);
  expect(ages.out).toContain("present");
});

test("questions.md: evidence: ratchets, a trend, and the identity census", () => {
  const ratchets = hs(lineOf(19, 0));
  expect(ratchets.code, ratchets.err).toBe(0);
  expect(ratchets.out).toContain("widgets");
  const trend = hs(lineOf(19, 1));
  expect(trend.code, trend.err).toBe(0);
  const lint = hs(lineOf(20));
  expect(lint.code, lint.err + lint.out).toBe(0);
});

test("questions.md: every line in the doc was run above or is allow-listed with its reason (a new row must be run)", () => {
  for (const r of rows) r.lines.forEach((l, i) => expect(used.has(`${r.n}.${i}`), `question ${r.n}: "${l}" is not run by any case`).toBe(true));
});
