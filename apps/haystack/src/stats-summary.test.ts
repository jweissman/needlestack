// NS-522 and NS-523: what hs stats says, from the data it already has. Pure: no repository, no process.

import { expect, test } from "bun:test";
import { headline, summary, type Stats } from "./stats.ts";

const base = {
  generated_at: "2026-12-11T12:00:00Z",
  window_days: 7,
  project: { name: "p", branch: "main", head: "abc1234", dirty: 0, commits_in_window: 3 },
  register: { sources: [], total: 10, by_state: { open: 4, closed: 6 }, by_kind: { defect: 7, requirement: 3 }, open_by_kind: { defect: 1 }, open_by_priority: { P1: 1 }, open_by_role: {}, faults: [] },
  next: [{ id: "NS-9", what: "do the thing", for: "human", reasons: [] }],
  gates: [],
  lanes: { in_flight: [] },
  queue: { landing: 0, queued: 0, blocked: [] },
  notes: { untriaged: 2, oldest: null },
  evidence: { schema: 1, fragile: { count: 3, rows: [] }, gone: { count: 0, rows: [] }, unproven: { count: 0, rows: [] }, unowned: { count: 5, rows: [] }, age: { last_verify: null, last_receipt: null, pins: 10, unrecorded: { count: 4, rows: [] } } },
} as unknown as Stats;

test("the opening sentence says what is in flight, what is blocked and what is next", () => {
  expect(headline(base)).toBe("no lanes in flight; nothing blocked; next: NS-9");
  const busy = { ...base, lanes: { in_flight: [{ id: "a", ahead: 1 }, { id: "b", ahead: 2 }] }, queue: { landing: 1, queued: 2, blocked: ["Q-1"] }, next: [] } as unknown as Stats;
  expect(headline(busy)).toBe("2 lanes in flight, 1 landing, 2 queued; 1 blocked (Q-1); nothing ready to start");
});

test("the summary: the sentence first, unowned work on the work line, proof in plain words", () => {
  const lines = summary(base).split("\n");
  expect(lines[1]).toBe("  no lanes in flight; nothing blocked; next: NS-9");
  expect(lines.find((l) => l.startsWith("  work"))).toBe("  work     4 open (5 with no owner) · 1 P1 · 2 notes to triage");
  expect(lines.find((l) => l.startsWith("  proof"))).toBe("  proof    6 of 10 claims checked here · 3 tests or files each hold up 3+ claims (hs stats proof)");
  expect(lines.some((l) => l.startsWith("  evidence"))).toBe(false);
});
