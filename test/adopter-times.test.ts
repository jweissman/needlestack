import { expect, test } from "bun:test";
import { ALL } from "../apps/haystack/src/commands/index.gen.ts";
import { READS, report } from "../scripts/adopter-times.ts";

test("the slow reads are named slowest first, and each that failed with what it said (NS-729)", () => {
  const t = (command: string, ms: number, code = 0) => ({ command, ms, code, lines: 3, said: code ? "hs: no such thing" : "" });
  expect(report([t("stats", 80), t("recon", 700.4), t("register tidy", 14_000), t("lint", 90, 2)], 400)).toBe(
    ["4 read commands · half take under 700 ms · 2 take 400 ms or more · 1 failed", "   14000 ms  hs register tidy  (3 lines)", "     700 ms  hs recon  (3 lines)", "  exit 2  hs lint: hs: no such thing"].join("\n"),
  );
});

test("every command it times is one hs has, and none is told to write (NS-729)", () => {
  const known = new Set(ALL.map((c) => c.name));
  expect(READS.map((r) => r.split(" ")[0]!).filter((n) => n && !known.has(n))).toEqual([]);
  expect(READS.filter((r) => /--apply|--update|refresh|run\b|--add|\badd\b|\bset\b/.test(r))).toEqual([]);
});
