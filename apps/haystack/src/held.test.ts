import { expect, test } from "bun:test";
import { heldResults, judgeWithSlack, leaves } from "./held.ts";

const BASE = JSON.stringify({ p95_ms: 42, alloc_mb: 12, census: { adventures: 120, shards: [30, 30] }, label: "perf" });

test("every number in a held file is a value, named by its path; text is ignored", () => {
  expect(leaves(JSON.parse(BASE))).toEqual([
    { path: "p95_ms", value: 42 }, { path: "alloc_mb", value: 12 }, { path: "census.adventures", value: 120 },
    { path: "census.shards.0", value: 30 }, { path: "census.shards.1", value: 30 },
  ]);
  expect(leaves(7)).toEqual([{ path: "value", value: 7 }]);
});

test("without a command each value is observed, with its freshness; nothing is judged or rewritten", () => {
  const r = heldResults("perf", { source: "test/perf-baseline.json" }, BASE, undefined, "2026-11-30");
  expect(r).toHaveLength(5);
  expect(r[0]).toMatchObject({ name: "perf/p95_ms", status: "observed", baseline: 42, detail: "held at 42 since 2026-11-30 by the repository's own tools" });
});

test("with today's reading each value is judged in its own direction, with slack for noisy numbers", () => {
  const today = JSON.stringify({ p95_ms: 43, alloc_mb: 11, census: { adventures: 121, shards: [30, 31] } });
  const r = heldResults("perf", { source: "x.json", directions: { "census.adventures": "nondecreasing", "census.shards.1": "nondecreasing" }, slack: 0.05 }, BASE, `perf run\n${today}`);
  expect(r.map((x) => `${x.name} ${x.status}`)).toEqual([
    "perf/p95_ms held", // 43 is within 5% of 42
    "perf/alloc_mb improved",
    "perf/census.adventures improved",
    "perf/census.shards.0 held",
    "perf/census.shards.1 improved",
  ]);
  expect(judgeWithSlack("nonincreasing", 50, 42, 0.05)).toBe("regressed");
  // A value today's reading lacks, or a reading that is not JSON, is an error, never a pass.
  expect(heldResults("perf", { source: "x.json" }, BASE, JSON.stringify({ p95_ms: 40 }))[1]).toMatchObject({ status: "error", detail: "today's reading has no alloc_mb" });
  expect(heldResults("perf", { source: "x.json" }, BASE, "no numbers here")[0]!.status).toBe("error");
  expect(heldResults("perf", { source: "x.json" }, "{oops")[0]).toMatchObject({ status: "error", detail: "x.json is not JSON" });
});
