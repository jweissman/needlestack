// NS-568: hs landing history shows local times, as the run's progress lines do, and says so once. No host zone is assumed:
// each test sets TZ itself.
import { afterEach, describe, expect, test } from "bun:test";
import type { Landing } from "./landing-record.ts";
import { renderHistory } from "./landing-history.ts";

const was = process.env.TZ;
afterEach(() => {
  process.env.TZ = was;
});

const landing = { id: "land-1", at: "2026-12-14T17:28:05.000Z", trunk: "main", strategy: "rebase-ff", from: "a".repeat(40), head: "b".repeat(40), gateRuns: 1, status: "landed", changes: [], closed: [], receipt: "" } as unknown as Landing;

describe("NS-568: landing history times", () => {
  test("shown in the local zone, which the header names once", () => {
    process.env.TZ = "Asia/Kolkata";
    const out = renderHistory([landing]);
    expect(out).toContain("2026-12-14 22:58  landed");
    expect(out.match(/times are local/g)).toHaveLength(1);
    expect(out).toContain("UTC+05:30");
    expect(out).not.toContain("17:28");
  });

  test("a recovered closure's committer offset is converted to the same zone", () => {
    process.env.TZ = "America/New_York";
    const out = renderHistory([], [{ at: "2026-12-14T18:28:05+01:00", sha: "c".repeat(40), closed: ["NS-1"] }]);
    expect(out).toContain("2026-12-14 12:28  closed: NS-1");
    expect(out).toContain("UTC-05:00");
  });

  test("in UTC it says UTC", () => {
    process.env.TZ = "UTC";
    expect(renderHistory([landing])).toContain("times are UTC");
  });
});
