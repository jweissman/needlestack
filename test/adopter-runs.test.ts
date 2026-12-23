import { expect, test } from "bun:test";
import { readRun, runLine } from "../scripts/adopter-runs.ts";

const log = (...lines: string[]) => lines.map((l) => `shadow\tUNKNOWN STEP\t2026-12-23T10:00:00.1234567Z ${l}`).join("\n");
const good = ["hs 0.3.10 (cf42885)", "✓ no disagreement", "  revisions observed   131 (need 5) · 9 trunk revisions without evidence", "✓ no known blocker: 131 revisions agree"];

test("an adopter's shadow run is one line: the hs it ran, what it observed, and whether both gates agreed (NS-722)", () => {
  const r = readRun(log(...good));
  expect(r).toEqual({ hs: "0.3.10", observed: 131, ready: true, agreed: true, faults: [] });
  expect(runLine("2026-12-23T10:00:00Z", r)).toBe("2026-12-23T10:00 · hs 0.3.10 · 131 observed · agrees · no blocker");
});

test("what does not hold is read from the log, since the job's own tick is green either way (NS-722)", () => {
  const r = readRun(log("hs 0.3.21 (abc1234)", "  ✗ OR-1 disappeared from provider native  (census c.json)", "✗ 2 disagreements: each is a reason not to promote yet", "  provider and census integrity  trial-ready  the census does not hold 3 items", "✗ not ready: 1 of 5 revisions observed", "##[error]Process completed with exit code 1."));
  expect(r).toMatchObject({ ready: false, agreed: false, integrity: "trial-ready: the census does not hold 3 items" });
  expect(r.faults).toHaveLength(4);
  expect(runLine("2026-12-23T10:00:00Z", r)).toContain("DISAGREES · not ready · trial-ready: the census does not hold 3 items · 4 faults");
  // A run that said nothing is not one that agreed.
  expect(runLine("2026-12-23T10:00:00Z", readRun(""))).toBe("2026-12-23T10:00 · hs ? · ? observed · parity not run · readiness not said");
});
