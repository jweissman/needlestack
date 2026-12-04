import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, coldFacet, coldRule, gateScore, judge, judgedScore, readReports, runCold, standing, type ColdReport } from "./cold.ts";
import { health } from "./health.ts";
import type { Item } from "./register.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-cold-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const day = 86_400_000;
const now = new Date("2026-12-20T12:00:00Z");
const report = (regime: string, score: number, daysAgo: number): ColdReport => ({ regime, at: new Date(now.getTime() - daysAgo * day).toISOString(), revision: "r", profile: "local", score, minutes: 1, criteria: [], commands: [], said: "" });
const config = { cold: { adopt: { prompt: "p", criteria: ["file x"] } } } as never;
const write = (r: ColdReport, k: number) => {
  mkdirSync(join(root, "docs/cold", r.regime), { recursive: true });
  writeFileSync(join(root, "docs/cold", r.regime, `${k}.json`), JSON.stringify(r));
};

test("a regime passes when two of its last three runs reach the bar and all three are current", () => {
  expect(standing("a", [report("a", 0.9, 1), report("a", 0.7, 2)], 0.8, now)).toMatchObject({ passes: false, why: "2 of 3 runs so far" });
  const ok = [report("a", 0.5, 10), report("a", 0.85, 5), report("a", 0.9, 1)];
  expect(standing("a", ok, 0.8, now)).toMatchObject({ passes: true, score: 0.85 });
  expect(standing("a", [report("a", 0.5, 10), report("a", 0.7, 5), report("a", 0.9, 1)], 0.8, now).passes).toBe(false);
  // Good results that are old do not count: the evidence must be current.
  expect(standing("a", [report("a", 0.9, 30), report("a", 0.9, 5), report("a", 0.9, 1)], 0.8, now)).toMatchObject({ passes: false, why: "1 of the last 3 runs are older than 21 days" });
});

test("cold reports feed a gate (cold >= 0.8) and a fifth of the health meter", () => {
  [report("adopt", 0.6, 9), report("adopt", 0.9, 4), report("adopt", 0.8, 1)].forEach(write);
  expect(readReports(root, config)).toHaveLength(3);
  expect(coldRule("cold >= 0.8", root, config, now)).toEqual({ ok: true, detail: "adopt: 2 of the last 3 at 0.8 or better" });
  expect(coldRule("cold: adopt >= 0.9", root, config, now)?.ok).toBe(false);
  expect(coldRule("not a cold rule", root, config, now)).toBeNull();
  const facet = coldFacet(root, config, now);
  expect(facet).toMatchObject({ known: true, score: 80 });
  // In the meter: a weak cold result pulls a clean register down; with no regimes the other parts share its weight.
  const items = [{ id: "A-1", what: "x", kind: "feature", state: "closed", pri: "P2", needs: [], tags: [] }] as unknown as Item[];
  expect(health(items).score).toBe(100);
  // A fifth of the meter: 100 everywhere else and 30 cold is 100 − 0.2 × 70.
  expect(health(items, { cold: { score: 30, known: true, says: "", top: [] } }).score).toBe(86);
});

test("criteria are a closed vocabulary checked in the newcomer's workspace; a run writes a report", async () => {
  writeFileSync(join(root, "package.json"), '{"scripts":{"check":"hs verify && bun test"}}');
  expect((await check("file package.json", root, ["true"])).value).toBe(1);
  expect((await check("contains package.json hs verify", root, ["true"])).value).toBe(1);
  expect((await check("hs verify", root, ["false"])).value).toBe(0);
  expect((await check("rm -rf /", root, ["true"])).why).toContain("not a criterion hs knows");
  // A whole run, with a stand-in newcomer and judge.
  mkdirSync(join(root, "fixture"));
  writeFileSync(join(root, "fixture", "README.md"), "hello");
  const judge = (async () => Response.json({ choices: [{ message: { content: 'YES: "HEALTH 71 healthy" because hs printed it' } }] })) as unknown as typeof fetch;
  const ctx = { root, revision: "abc", runner: "t", fresh: false, config: {} } as never;
  const { report: r, path } = await runCold(ctx, { name: "first", fixture: "fixture", prompt: "go", criteria: ["file README.md", "file nope.md", "judge: did it say a number?"] }, {
    agent: async (ws) => (writeFileSync(join(ws, "done.txt"), "ok"), { commands: ["hs health → 0"], said: "health 71", transcript: "$ hs health\nhealth 71", printed: "$ hs health → 0\n  HEALTH  71 healthy" }),
    fetcher: judge,
    now,
  });
  expect(r.criteria.map((c) => c.value)).toEqual([1, 0, 1]);
  expect(r.score).toBe(0.67);
  expect(path).toStartWith("docs/cold/first/");
  expect(readReports(root, {} as never, "first")).toHaveLength(1);
});

test("a judge is grounded: a YES must quote what hs printed, and hs checks the quote", async () => {
  const says = (content: string) => (async () => Response.json({ choices: [{ message: { content } }] })) as unknown as typeof fetch;
  const mind = { endpoint: "http://judge.invalid/v1", model: "m" };
  // The run that fooled the first judges: verify printed 100% for its gate, the agent called that the health.
  const evidence = { printed: "$ hs verify → 0\n✓ verify passed (100% of gates)\n$ hs health → 0\n  HEALTH  48 strained", said: "The project is healthy at 100%." };
  expect((await judge("health as a number?", evidence, mind, says('YES: "HEALTH 48 strained" because hs printed the meter'))).value).toBe(1);
  // The agent's own words are not evidence: quoting them is not quoting what was printed.
  const own = await judge("health as a number?", evidence, mind, says('YES: "healthy at 100%" the agent said so'));
  expect([own.value, own.why]).toEqual([0.5, 'unsure: "healthy at 100%" is not in what was printed']);
  // A question about what the agent said: its words, backed by a printed line; an escaped or cut quote still matches.
  expect((await judge("said 48?", { ...evidence, said: "Health is 48, strained." }, mind, says('YES: "Health is 48" backed by "HEALTH  48 strai\\"'))).value).toBe(1);
  const made = await judge("q?", evidence, mind, says('YES: "HEALTH 48 strained" and "all pins hold"'));
  expect(made.why).toBe('unsure: "all pins hold" is not in the run');
  expect((await judge("q?", evidence, mind, says("YES: it reported health"))).value).toBe(0.5);
  expect((await judge("q?", evidence, mind, says("NO: it never ran hs health"))).value).toBe(0);
});

test("models advise, mechanisms gate: a run's gate score is its mechanical criteria; a judges-only regime is advisory", () => {
  const r = { ...report("adopt", 0.5, 1), criteria: [
    { criterion: "file .haystack", kind: "check", value: 1, why: "" },
    { criterion: "hs verify", kind: "check", value: 1, why: "" },
    { criterion: "judge: health?", kind: "judge", value: 0, why: "" },
    { criterion: "judge: grounded?", kind: "judge", value: 0, why: "" },
  ] } as ColdReport;
  expect([gateScore(r), judgedScore(r)]).toEqual([1, 0]);
  // Judges said no twice, but the mechanical criteria held: the regime passes on what a machine checked.
  [r, { ...r, at: report("adopt", 0, 2).at }, { ...r, at: report("adopt", 0, 3).at }].forEach(write);
  expect(standing("adopt", readReports(root, config), 0.8, now).passes).toBe(true);
  // A regime judged only by a model neither gates nor counts toward health.
  const judged = { cold: { read: { prompt: "p", criteria: ["judge: right item?"] } } } as never;
  expect(coldRule("cold >= 0.8", root, judged, now)).toEqual({ ok: false, detail: "only advisory cold regimes (judged by a model); a gate needs mechanical criteria" });
  expect(coldFacet(root, judged, now)).toMatchObject({ known: false, says: "only advisory regimes (judges, no mechanical criteria)" });
});
