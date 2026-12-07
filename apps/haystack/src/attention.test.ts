import { expect, test } from "bun:test";
import { attention, renderAttention, type Signals } from "./attention.ts";

// NS-322: one feed of what needs a person, decided by rules from structured signals; never by a model.

const now = new Date("2026-12-07T12:00:00Z");
const quiet: Signals = { verify: { status: "passed", revision: "abc1234", at: "2026-12-07T11:00:00Z", behind_head: false, detail: [] }, stopTheLine: [], decisions: [], constraints: [], now };

test("a quiet repository says nothing needs you, in so many words", () => {
  const a = attention(quiet);
  expect(a).toEqual({ needs: [], watching: [] });
  expect(renderAttention(a)).toBe("Nothing needs you.");
});

test("what needs a person: failing checks here, stop-the-line work, a failed provider, decisions, waiting work; the rest is watched", () => {
  const s: Signals = {
    verify: { status: "failed", outcome: "fails", revision: "abc1234", at: "2026-12-07T11:00:00Z", behind_head: false, detail: ["pin: travel/ferry does not hold", "ratchet: tests regressed"] },
    stopTheLine: [{ id: "X-9", what: "the build eats data" }],
    decisions: [{ id: "X-4", what: "choose a licence", holds: 3 }],
    constraints: [
      { check: "review", verdict: "warn", says: "2 lane(s) have waited over 2 days for a decision", next: "hs lane list" },
      { check: "intake", verdict: "warn", says: "130 open (budget 120)", next: "hs tidy" },
      { check: "initiatives", verdict: "ok", says: "3 active (limit 3)" },
    ],
    providers: "provider specs: the last attempt failed: provider specs exited 2; provider docs: accepted at 1111111, HEAD is 2222222 (stale)",
    now,
  };
  const a = attention(s);
  expect(a.needs.map((n) => n.says)).toEqual([
    "Checks fail at this revision: pin: travel/ferry does not hold (and 1 more)",
    "Stop the line: X-9 the build eats data",
    "provider specs: the last attempt failed: provider specs exited 2",
    "Decide X-4: choose a licence (holds 3 items back)",
    "2 lane(s) have waited over 2 days for a decision",
  ]);
  expect(a.watching.map((w) => w.says)).toEqual(["provider docs: accepted at 1111111, HEAD is 2222222 (stale)", "130 open (budget 120)"]);
  // The same signals give the same feed: nothing in it is a judgement call.
  expect(attention(s)).toEqual(a);
  const text = renderAttention(a);
  expect(text).toStartWith("Needs you\n  1. Checks fail at this revision");
  expect(text).toEndWith("Nothing else needs you.");
});

test("checks that could not run, or that are behind the newest change, are said as such", () => {
  expect(attention({ ...quiet, verify: { ...quiet.verify!, status: "failed", outcome: "unknown", detail: ["ratchet: tests could not be measured (killed by SIGTERM)"] } }).needs[0]!.says).toBe(
    "The checks could not run at this revision: ratchet: tests could not be measured (killed by SIGTERM)",
  );
  const behind = attention({ ...quiet, verify: { ...quiet.verify!, status: "failed", behind_head: true } });
  expect(behind.needs).toEqual([]);
  expect(behind.watching[0]!.says).toBe("The newest change is not checked yet (last check failed at abc1234, 1h ago)");
  expect(attention({ ...quiet, verify: undefined }).watching[0]!.says).toBe("Nothing has checked this repository yet");
});
