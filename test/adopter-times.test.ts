import { expect, test } from "bun:test";
import { ALL } from "../apps/haystack/src/commands/index.gen.ts";
import { changed, firsts, longestWait, NOT_ASKED, READS, reads, report } from "../scripts/adopter-times.ts";
import { typedAs } from "../apps/haystack/src/commands/registry.ts";

const t = (command: string, ms: number, code = 0, out = "") => ({ command, ms, code, lines: 3, said: code ? "hs: no such thing" : "", out });

test("the slow reports are named slowest first, and each that failed with what it said (NS-729)", () => {
  expect(report([t("stats", 80), t("recon", 700.4), t("register tidy", 14_000), t("lint", 90, 2)], 400)).toBe(
    ["4 reports · half take under 700 ms · 2 take 400 ms or more · 1 did not exit 0", "   14000 ms  hs register tidy  (3 lines)", "     700 ms  hs recon  (3 lines)", "  exit 2  hs lint: hs: no such thing"].join("\n"),
  );
});

test("every command is asked, with each word its report offers, or is listed with why it is not, and none is told to write (NS-809)", () => {
  const all = reads(ALL);
  const known = new Set([...ALL.map((c) => c.name), "help"]); // hs help ideas
  const asked = new Set([...all, ...READS].map((r) => r.split(" ")[0]!));
  expect([...asked].filter((n) => n && !known.has(n))).toEqual([]);
  const typed = new Set([...all, ...READS]);
  expect(ALL.filter((c) => !typed.has(typedAs(c)) && !asked.has(typedAs(c)) && !NOT_ASKED[c.name]).map((c) => c.name)).toEqual([]);
  expect(Object.keys(NOT_ASKED).filter((n) => !known.has(n))).toEqual([]);
  expect(all).toEqual(expect.arrayContaining(["ci", "assess", "news", "doctor", "readiness", "readiness urgent", "mission path", "register history ITEM"]));
  expect(all.filter((r) => /--apply|--update|refresh|run\b|--add|\badd\b|\bset\b|\bpush\b/.test(r))).toEqual([]);
});

test("since an earlier hs: what a report says now and did not, whatever only time or the version changed left out (NS-809)", () => {
  const before = [t("stats", 100, 0, "work 3 open\nread in 20 ms\nhs 0.4.5@abc"), t("doctor", 700, 0, "fine\n"), t("news", 100, 0, "nothing\n"), t("mission path", 50, 2), t("trend", 50)];
  const after = [t("stats", 90, 0, "work 3 open\nread in 35 ms\nhs 0.4.6@def"), t("doctor", 400, 0, "2 to fix\n"), t("news", 300, 0, "nothing\n"), t("mission path", 60), t("trend", 50, 2)];
  expect(changed(before, after)).toBe(
    ["  hs doctor", "    - fine", "    + 2 to fix", "  hs news  100 → 300 ms", "  hs mission path: a new report, 3 lines", "  hs trend  exit 0 → 2"].join("\n"),
  );
  expect(changed(before.slice(0, 1), after.slice(0, 1))).toBe("  every report says what it said");
});

test("a first question over five seconds, silent for over one, or that failed is marked, slowest first (NS-986)", () => {
  expect([longestWait(900, []), longestWait(5000, [700, 1000, 4800]), longestWait(3000, [100, 200])]).toEqual([900, 3800, 2800]);
  expect(firsts([{ command: "doctor", ms: 460, silent: 450, code: 0 }, { command: "repo", ms: 5200, silent: 1100, code: 0 }, { command: "news", ms: 3800, silent: 640, code: 1 }])).toBe(
    ["3 first questions, each after a clone and its hs verify · 2 over what is meant", "  in all   silent", "  5.2 s    1.1 s  hs repo  ✗ over 5 s, silent for over 1 s", "  3.8 s    0.6 s  hs news  ✗ exit 1", "  0.5 s    0.5 s  hs doctor"].join("\n"),
  );
});
