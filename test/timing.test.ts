// NS-597: the read-time script's parsing and aggregation. No test here asserts a duration: timing belongs to the ratchet.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ITERATIONS, READS, RESOLUTION_MS, lowest, parseArgs, quantile, summarise, suspects, worstRatio } from "../scripts/timing.ts";

const baselineText = readFileSync(join(import.meta.dir, "../ratchets/read_times.json"), "utf8");

describe("timing aggregation", () => {
  test("quantile takes the nearest rank, rounded down, of the sorted samples", () => {
    expect(quantile([9, 1, 5, 3, 7], 0)).toBe(1);
    expect(quantile([9, 1, 5, 3, 7], 0.25)).toBe(3);
    expect(quantile([9, 1, 5, 3, 7], 1)).toBe(9);
    expect(() => quantile([], 0.5)).toThrow("no samples");
  });

  test("summarise drops the warm-up and keeps the lower quartile, to one decimal", () => {
    // warm-up 400 is dropped; of 8 timed runs the lower quartile is the third smallest
    expect(summarise([400, 30.04, 31, 32.26, 90, 120, 33, 34, 35])).toBe(32.3);
  });

  test("a reading under the resolution is reported as the resolution", () => {
    expect(summarise([5, 0.2, 0.3, 0.4, 0.5])).toBe(RESOLUTION_MS);
  });

  test("one sample is still a reading (the warm-up is kept when nothing else is)", () => {
    expect(summarise([40])).toBe(40);
  });

  test("suspects names the keys above the factor times their baseline, and none the baseline lacks", () => {
    const base = { orchard: { next: 20, stats: 2 }, kyrie: { next: 30 } };
    const now = { orchard: { next: 31, stats: 3 }, kyrie: { next: 44, extra: 999 } };
    expect(suspects(now, base, 1.5)).toEqual(["orchard.next"]);
    expect(suspects(now, base, 1.4)).toEqual(["orchard.next", "orchard.stats", "kyrie.next"]);
  });

  test("lowest keeps each key's lower reading and every key either round has", () => {
    expect(lowest({ a: { x: 10, y: 5 } }, { a: { x: 7, z: 1 }, b: { w: 3 } })).toEqual({ a: { x: 7, y: 5, z: 1 }, b: { w: 3 } });
  });
});

describe("timing arguments", () => {
  test("defaults, and the flags", () => {
    expect(parseArgs([])).toEqual({ table: false, startup: false, iterations: ITERATIONS, worst: false });
    expect(parseArgs(["--table", "--startup", "--iterations", "4", "--worst"])).toEqual({ table: true, startup: true, iterations: 4, worst: true });
  });

  test("a bad iteration count is refused", () => {
    expect(() => parseArgs(["--iterations", "1"])).toThrow("at least 2");
    expect(() => parseArgs(["--iterations", "x"])).toThrow("at least 2");
  });
});

describe("the read_times measure", () => {
  const names = READS.map((r) => r.name);

  test("its baseline holds a number for every read on each repository, and nothing else", () => {
    const base = JSON.parse(baselineText) as Record<string, Record<string, number>>;
    expect(Object.keys(base).sort()).toEqual(["kyrie", "large", "orchard"]);
    for (const [repo, reads] of Object.entries(base)) expect(Object.keys(reads).sort()).toEqual(READS.filter((r) => (r.on ?? ["orchard", "kyrie"]).includes(repo)).map((r) => r.name).sort());
    expect(READS.filter((r) => r.miss).map((r) => r.name)).toEqual(["stats~miss", "next~miss", "next~miss"]);
  });

  test("worstRatio is the largest reading over its baseline, to two decimals", () => {
    const base = { orchard: { next: 20, stats: 2 }, kyrie: { next: 30 } };
    expect(worstRatio({ orchard: { next: 20, stats: 2 }, kyrie: { next: 30 } }, base)).toBe(1);
    expect(worstRatio({ orchard: { next: 25, stats: 2 }, kyrie: { next: 70 } }, base)).toBe(2.33);
    expect(worstRatio({ orchard: { next: 10, stats: 2 }, kyrie: { next: 15 } }, base)).toBe(1);
  });

  test("a read the baseline has and today lacks is the worst there can be", () => {
    expect(worstRatio({ orchard: { next: 20 } }, { orchard: { next: 20, stats: 2 } })).toBe(Infinity);
  });
});
