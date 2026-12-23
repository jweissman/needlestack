import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coldFacet, coldRule, gateScore, readReports, standing, type ColdReport } from "./cold.ts";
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
  expect(facet).toMatchObject({ known: true, score: 80, says: "1 of 1 journeys pass, tried 2026-12-19" });
  // A journey only a model judges is out of the score, and is named (NS-755).
  const both = { cold: { adopt: { prompt: "p", criteria: ["file x"] }, read: { prompt: "p", criteria: ["judge: right?"] } } } as never;
  expect(coldFacet(root, both, now)).toMatchObject({ score: 80, says: "1 of 1 journeys pass, tried 2026-12-19 · not counted, as only a model judges it: read (not tried in the last 21 days)" });
  // In the meter: a weak cold result pulls a clean register down; with no regimes the other parts share its weight.
  const items = [{ id: "A-1", what: "x", kind: "feature", state: "closed", pri: "P2", needs: [], tags: [] }] as unknown as Item[];
  expect(health(items).score).toBe(100);
  // A fifth of the meter: 100 everywhere else and 30 cold is 100 − 0.2 × 70 (a debt item, closed, so that debt is judged: NS-744).
  expect(health([...items, { ...items[0]!, id: "A-2", kind: "debt" }], { cold: { score: 30, known: true, says: "", top: [] } }).score).toBe(86);
});

test("models advise, mechanisms gate: a run's gate score is its mechanical criteria; a judges-only regime is advisory", () => {
  const r = { ...report("adopt", 0.5, 1), criteria: [
    { criterion: "file .haystack", kind: "check", value: 1, why: "" },
    { criterion: "hs verify", kind: "check", value: 1, why: "" },
    { criterion: "judge: health?", kind: "judge", value: 0, why: "" },
    { criterion: "judge: grounded?", kind: "judge", value: 0, why: "" },
  ] } as ColdReport;
  expect(gateScore(r)).toBe(1);
  // Judges said no twice, but the mechanical criteria held: the regime passes on what a machine checked.
  [r, { ...r, at: report("adopt", 0, 2).at }, { ...r, at: report("adopt", 0, 3).at }].forEach(write);
  expect(standing("adopt", readReports(root, config), 0.8, now).passes).toBe(true);
  // A regime judged only by a model neither gates nor counts toward health.
  const judged = { cold: { read: { prompt: "p", criteria: ["judge: right item?"] } } } as never;
  expect(coldRule("cold >= 0.8", root, judged, now)).toEqual({ ok: false, detail: "only advisory cold regimes (judged by a model); a gate needs mechanical criteria" });
  expect(coldFacet(root, judged, now)).toMatchObject({ known: false, says: "only advisory regimes (judges, no mechanical criteria)" });
});
