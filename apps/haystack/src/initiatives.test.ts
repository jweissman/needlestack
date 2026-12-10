// NS-437: initiatives as standing deltas. Readings are fixtures (no measure runs, no network); the sprint cycle runs
// the real CLI in a throwaway git repository.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { health } from "./health.ts";
import { blocking, describe, initiativeProblems, judge, missedTwice, parsePerSprint, type ReadingLike } from "./initiatives.ts";
import { recordReading } from "./measure.ts";
import { DEFAULT_QUESTIONS } from "./sprint-retro.ts";
import { projectHealth } from "./health.ts";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-initiatives-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const r = (name: string, at: string, value: number): ReadingLike => ({ name, kind: "measure", at: `${at}T12:00:00.000Z`, value });
const S1 = { id: "S-1", start: "2026-11-01", end: "2026-11-14", closed: "2026-11-14" };
const S2 = { id: "S-2", start: "2026-11-15", end: "2026-11-28", closed: "2026-11-28" };
const S3 = { id: "S-3", start: "2026-11-29", end: "2026-12-12" };

test("per_sprint needs a sign: relative, absolute, and either direction", () => {
  expect(parsePerSprint("-2%")).toEqual({ direction: -1, relative: true, amount: 2 });
  expect(parsePerSprint("-50")).toEqual({ direction: -1, relative: false, amount: 50 });
  expect(parsePerSprint("+1")).toEqual({ direction: 1, relative: false, amount: 1 });
  for (const bad of ["2%", "", "-", "-x", "1"]) expect(() => parsePerSprint(bad)).toThrow(/per_sprint/);
});

test("met, missed and unknown: the reading at or before the start against the latest; none at the start is never a pass", () => {
  const rs = [r("lines", "2026-10-30", 1000), r("lines", "2026-11-01", 1000), r("lines", "2026-11-10", 985), r("size", "2026-11-20", 5)];
  const lean = { measure: "lines", per_sprint: "-2%" };
  // 1000 → 985 needs -20 (2%): missed. -1% would have been met.
  expect(judge("lean", lean, S1, rs)).toMatchObject({ verdict: "missed", start: 1000, now: 985, delta: -15, needed: -20 });
  expect(judge("lean", { measure: "lines", per_sprint: "-1%" }, S1, rs)).toMatchObject({ verdict: "met", needed: -10 });
  expect(judge("lean", { measure: "lines", per_sprint: "-10" }, S1, rs).verdict).toBe("met");
  expect(judge("grow", { measure: "lines", per_sprint: "+1" }, S1, rs).verdict).toBe("missed");
  // No reading on or before the start: unknown, with the reason; a measure with no readings at all too.
  expect(judge("lean", { measure: "size", per_sprint: "-1" }, S1, rs)).toMatchObject({ verdict: "unknown", why: expect.stringContaining("on or before 2026-11-01") });
  expect(judge("x", { measure: "nothing", per_sprint: "-1" }, S1, rs).verdict).toBe("unknown");
  // A start reading and nothing after it cannot show a change.
  expect(judge("lean", lean, S2, [r("lines", "2026-11-10", 985)]).verdict).toBe("unknown");
  // A running sprint reads the latest reading; a closed one stops at its closing day.
  expect(judge("lean", lean, S3, [r("lines", "2026-11-29", 900), r("lines", "2026-12-05", 870)])).toMatchObject({ verdict: "met", now: 870 });
  expect(judge("lean", lean, S1, [...rs, r("lines", "2026-11-20", 500)])).toMatchObject({ now: 985 });
  expect(describe(judge("lean", lean, S1, rs))).toBe("lean (lines -2%) missed: 1000 at the start of S-1, 985 now (-15); needed -20");
  expect(blocking([judge("lean", lean, S1, rs), judge("lean", { measure: "lines", per_sprint: "-1%" }, S1, rs)])).toHaveLength(1);
  // A ratchet's readings count too; a pin's do not.
  expect(judge("p", { measure: "k", per_sprint: "-1" }, S1, [{ name: "k", kind: "pin", at: "2026-10-01T00:00:00Z", value: 3 }]).verdict).toBe("unknown");
});

test("lint problems: an unparseable delta and a measure that is not declared", () => {
  const cfg = { measure: { lines: { command: "x" } }, ratchet: { r: {} }, initiative: { a: { measure: "lines", per_sprint: "-2%" }, b: { measure: "nope", per_sprint: "2" }, c: { measure: "r", per_sprint: "+1" } } } as never;
  const problems = initiativeProblems(cfg);
  expect(problems.map((p) => p.name)).toEqual(["b", "b"]);
  expect(problems[0]!.message).toContain('per_sprint "2"');
  expect(problems[1]!.message).toContain('measure "nope"');
});

test("missed two sprints running counts against health: a debt term and a health line", () => {
  const cfg = { initiative: { lean: { measure: "lines", per_sprint: "-2%" } } } as never;
  const rs = [r("lines", "2026-11-01", 1000), r("lines", "2026-11-14", 995), r("lines", "2026-11-15", 995), r("lines", "2026-11-28", 990)];
  expect(missedTwice(cfg, [S1, S2], rs)).toEqual(["lean"]);
  expect(missedTwice(cfg, [S1, S2], [...rs.slice(0, 2), r("lines", "2026-11-28", 900)])).toEqual([]);
  expect(missedTwice(cfg, [S2], rs)).toEqual([]);
  // An unknown is not a miss; a running sprint is not judged yet.
  expect(missedTwice(cfg, [S1, S2], [])).toEqual([]);
  expect(missedTwice(cfg, [S1, S2, S3], rs)).toEqual(["lean"]);
  const items = [{ id: "D-1", what: "d", kind: "debt", state: "open", pri: "P2", needs: [], section: "", source: "r.md", line: 1 }] as never;
  const plain = health(items);
  const worse = health(items, { missedInitiatives: ["lean"] });
  expect(worse.facets.debt.score).toBeLessThan(plain.facets.debt.score);
  expect(worse.facets.debt.says).toContain("1 initiative missed two sprints running (lean)");
  expect(plain.facets.debt.says).not.toContain("initiative");
});

// ---- the CLI, in a repository ----

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const git = (...args: string[]) => {
  const p = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
};
const hs = async (...args: string[]) => {
  const p = Bun.spawn([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
  return { code: await p.exited, stdout, stderr };
};

const CONFIG = `[repository]
[register]
sources = ["docs/register.md"]
[sprint]
dir = "docs/sprints"
[stream.all]
where = "kind = feature"
[measure.lines]
command = "echo 1"
[initiative.lean]
about = "smaller"
measure = "lines"
per_sprint = "-2%"
[gate.verify]
requires = ["lint"]
`;

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

function fixture(readings: [number, number][]) {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  write(".haystack", CONFIG);
  write("docs/register.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| R-1 | one | feature | open | P2 | a |\n");
  // The sprint has had its retro (NS-448): closing needs one, and these tests are about initiatives.
  const retro = DEFAULT_QUESTIONS.map((q) => `### ${q}\n\n(no answer)\n`).join("\n");
  write("docs/sprints/S-1.md", `# Sprint S-1: ${day(3)} → ${day(-10)}\n\n## all\n\n- [ ] **R-1** P2 feature: one\n\n## Retro\n\n${retro}`);
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  for (const [ago, value] of readings) recordReading(root, { kind: "measure", name: "lines", at: `${day(ago)}T12:00:00.000Z`, revision: "abc", value, cached: false });
}

test("hs initiatives: the running sprint's delta against its target, as text and JSON", async () => {
  fixture([[4, 1000], [0, 970]]);
  const j = JSON.parse((await hs("initiatives", "--json")).stdout);
  expect(j.sprint).toBe("S-1");
  expect(j.initiatives[0]).toMatchObject({ initiative: "lean", verdict: "met", start: 1000, now: 970, needed: -20 });
  const text = (await hs("initiatives")).stdout;
  expect(text).toContain("✓ lean (lines -2%) met: 1000 at the start of S-1, 970 now (-30); needed -20");
});

test("sprint cycle refuses while an initiative is missed or unknown, naming start, now and needed; --force --reason closes it and records the reason", async () => {
  fixture([[4, 1000], [0, 995]]);
  const refused = await hs("sprint", "cycle", "--apply");
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain("S-1 cannot close: lean (lines -2%) missed: 1000 at the start of S-1, 995 now (-5); needed -20");
  expect(readFileSync(join(root, "docs/sprints/S-1.md"), "utf8")).not.toContain("Review");
  // --force alone is not enough: a reason is the record.
  const noReason = await hs("sprint", "cycle", "--apply", "--force");
  expect(noReason.code).not.toBe(0);
  expect(noReason.stderr).toContain("needs --reason");
  const forced = await hs("sprint", "cycle", "--apply", "--force", "--reason", "the migration grew the code on purpose");
  expect(forced.code).toBe(0);
  const frozen = readFileSync(join(root, "docs/sprints/S-1.md"), "utf8");
  expect(frozen).toContain("## Review");
  expect(frozen).toContain("**Forced close:** lean (lines -2%) missed");
  expect(frozen).toContain("Reason: the migration grew the code on purpose");
});

test("sprint cycle: no reading at the sprint's start is unknown and refuses, never a pass; a met initiative closes with no force", async () => {
  fixture([[0, 995]]);
  const refused = await hs("sprint", "cycle", "--apply");
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain("lean (lines -2%) is unknown: no reading of lines on or before");
  rmSync(join(root, ".git/haystack"), { recursive: true, force: true });
  for (const [ago, value] of [[4, 1000], [0, 900]] as const) recordReading(root, { kind: "measure", name: "lines", at: `${day(ago)}T12:00:00.000Z`, revision: "abc", value, cached: false });
  const ok = await hs("sprint", "cycle", "--apply");
  expect(ok.code).toBe(0);
  expect(readFileSync(join(root, "docs/sprints/S-1.md"), "utf8")).not.toContain("Forced close");
});

test("health reads the sprints: a miss in each of the last two closed sprints is a line in the debt facet", async () => {
  fixture([]);
  const rows: [number, number][] = [[40, 1000], [27, 995], [26, 995], [13, 990]];
  for (const [ago, value] of rows) recordReading(root, { kind: "measure", name: "lines", at: `${day(ago)}T12:00:00.000Z`, revision: "abc", value, cached: false });
  write("docs/sprints/S-1.md", `# Sprint S-1: ${day(40)} → ${day(27)}\n\n## all\n\n- [ ] **R-1** P2 feature: one\n\n## Review\n\n_Closed on ${day(27)} by \`hs sprint cycle\`._\n`);
  write("docs/sprints/S-2.md", `# Sprint S-2: ${day(26)} → ${day(13)}\n\n## all\n\n- [ ] **R-1** P2 feature: one\n\n## Review\n\n_Closed on ${day(13)} by \`hs sprint cycle\`._\n`);
  const h = await projectHealth(root, await readHaystackConfig(root));
  expect(h.facets.debt.says).toContain("1 initiative missed two sprints running (lean)");
});
