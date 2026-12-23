// NS-522 and NS-523: what hs stats says, from the data it already has. Pure: no repository, no process.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activeOf, headline, itemsInQueue, summary, type Stats } from "./stats.ts";
import { liveItems, queueLine, superseded, type Queue, type QueueItem } from "./landing-queue.ts";

const base = {
  generated_at: "2026-12-11T12:00:00Z",
  window_days: 7,
  project: { name: "p", branch: "main", head: "abc1234", dirty: 0, commits_in_window: 3 },
  register: { unowned: 3, sources: [], total: 10, by_state: { open: 4, closed: 6 }, by_kind: { defect: 7, requirement: 3 }, open_by_kind: { defect: 1 }, open_by_priority: { P1: 1 }, open_by_role: {}, faults: [] },
  next: [{ id: "NS-9", what: "do the thing", for: "human", reasons: [] }],
  gates: [],
  lanes: { in_flight: [] },
  queue: { landing: 0, queued: 0, blocked: [] },
  notes: { untriaged: 2, oldest: null },
  evidence: { schema: 1, fragile: { count: 3, rows: [] }, gone: { count: 0, rows: [] }, unproven: { count: 0, rows: [] }, shallow: { count: 0, rows: [] }, unowned: { count: 5, rows: [] }, age: { last_verify: null, last_receipt: null, pins: 10, unrecorded: { count: 4, rows: [] } } },
} as unknown as Stats;

test("the opening sentence says what is in flight, what is blocked and what is next", () => {
  expect(headline(base)).toBe("no lanes in flight; nothing blocked; next: NS-9");
  const busy = { ...base, lanes: { in_flight: [{ id: "a", ahead: 1 }, { id: "b", ahead: 2 }] }, queue: { landing: 1, queued: 2, blocked: ["Q-1"] }, next: [] } as unknown as Stats;
  expect(headline(busy)).toBe("2 lanes in flight, 1 landing, 2 queued; 1 blocked (Q-1); next: resume or retire Q-1 (hs next)");
  const idle = { ...busy, queue: { landing: 0, queued: 0, blocked: [] } };
  expect(headline({ ...idle, lanes: { in_flight: [], unlanded: [{ branch: "feat-x", ahead: 1 }] } } as unknown as Stats)).toBe("no lanes in flight; nothing blocked; next: hs land feat-x --dry-run");
  expect(headline({ ...idle, lanes: { in_flight: [], unlanded: [{ branch: "a", ahead: 1 }, { branch: "b", ahead: 1 }] } } as unknown as Stats)).toContain("next: 2 branches ahead of trunk: hs landing enqueue a,b --batch --apply");
  expect(headline({ ...idle, lanes: { in_flight: [] } } as unknown as Stats)).toContain("nothing ready to start");
});

test("the summary: the sentence first, unowned work on the work line, proof in plain words", () => {
  const lines = summary(base).split("\n");
  expect(lines[1]).toBe("  no lanes in flight; nothing blocked; next: NS-9");
  expect(lines.find((l) => l.startsWith("  work"))).toBe("  work     4 open (3 with no owner) · 1 P1 · 2 notes to triage");
  expect(lines.find((l) => l.startsWith("  proof"))).toBe("  proof    6 of 10 claims checked here · 3 tests or files each hold up 3+ claims (hs stats proof)");
  expect(lines.some((l) => l.startsWith("  evidence"))).toBe(false);
});

const sha = (c: string) => c.repeat(40);
const entry = (id: string, name: string, state: QueueItem["state"], c = "a"): QueueItem =>
  ({ kind: "entry", id, at: "t", by: "x", refs: [{ name, sha: sha(c), kind: "lane" }], batch: false, trunk: "main", tags: [], state, since: "t", history: [] });

test("landing: a failure a later entry superseded is not counted (NS-523)", () => {
  const q: Queue = {
    faults: [],
    items: [
      entry("Q-1", "plan", "failed", "a"), // the same lane landed later
      entry("Q-2", "plan", "landed", "b"),
      entry("Q-3", "vocab", "failed", "c"), // other name, but the same commit is queued again
      entry("Q-4", "vocab-again", "queued", "c"),
      entry("Q-5", "help", "failed", "d"), // nothing replaced it
      entry("Q-6", "scripts", "failed", "e"), // a later entry for other commits and another name does not
      entry("Q-7", "other", "landed", "f"),
    ],
  };
  expect(superseded(q, q.items[0]!)).toBe(true);
  expect(superseded(q, q.items[2]!)).toBe(true);
  expect(superseded(q, q.items[4]!)).toBe(false);
  expect(superseded(q, q.items[5]!)).toBe(false);
  expect(liveItems(q).map((i) => i.id)).toEqual(["Q-2", "Q-4", "Q-5", "Q-6", "Q-7"]);
  expect(queueLine(q)).toBe("1 queued · 2 failed");
});

test("active: lanes in flight count when the register marks nothing active (NS-523)", () => {
  const withLanes = (active: number, n: number) => ({ register: { by_state: { active } }, lanes: { in_flight: Array.from({ length: n }, (_, i) => ({ id: `l${i}`, ahead: 1 })) } }) as unknown as Stats;
  expect(activeOf(withLanes(0, 0))).toBe("0 active");
  expect(activeOf(withLanes(0, 3))).toBe("3 active (lanes in flight)");
  expect(activeOf(withLanes(2, 3))).toBe("2 active");
});

test("next never names an item whose lane is in the landing queue (NS-523)", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-stats-queue-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    const dir = join(root, ".git", "haystack");
    mkdirSync(dir, { recursive: true });
    const lane = (id: string, item: string) => ({ id, kind: "worktree", branch: `lane/${id}`, path: join(root, id), base: "x", item, created: "t" });
    writeFileSync(join(dir, "lanes.json"), JSON.stringify({ lanes: [lane("plan", "NS-1"), lane("help", "NS-2"), lane("old", "NS-3")] }));
    const line = (id: string, name: string, to: string) => [
      JSON.stringify({ kind: "entry", id, at: "t", by: "x", refs: [{ name, sha: sha("a"), kind: "lane" }], batch: false, trunk: "main", tags: [] }),
      ...(to === "queued" ? [] : [JSON.stringify({ kind: "transition", id, at: "t", by: "x", from: "queued", to })]),
    ];
    writeFileSync(join(dir, "landing-queue.ndjson"), [...line("Q-1", "plan", "queued"), ...line("Q-2", "help", "gating"), ...line("Q-3", "old", "gating"), JSON.stringify({ kind: "transition", id: "Q-3", at: "t", by: "x", from: "gating", to: "landed" })].join("\n") + "\n");
    expect([...(await itemsInQueue(root))].sort()).toEqual(["NS-1", "NS-2", "help", "plan"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
