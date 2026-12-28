// NS-320: a bounded near-miss check. A register whose state column holds a paragraph (Kyrie) made every history
// snapshot build an edit-distance table per row; the length difference rules such a cell out without one.
import { expect, test } from "bun:test";
import { distance, within } from "./register-words.ts";
import { normalize } from "./register-parse.ts";

test("within agrees with distance at every bound", () => {
  const words = ["open", "opne", "closed", "clsoed", "active", "held", "status", "stauts", "", "a", "deferred", "x".repeat(40)];
  for (const a of words) for (const b of words) for (const max of [0, 1, 2, 3]) expect(within(a, b, max)).toBe(distance(a, b) <= max);
});

test("a paragraph in the state column is an unknown state with no near miss, and costs no distance table", () => {
  const para = `closed (27 Nov): ${"the shared rules are packages; ".repeat(400)}`;
  const rows = Array.from({ length: 300 }, (_, i) => ({ source: "r.md", line: i + 1, section: "", cells: { id: `OR-${i}`, what: "w", state: `x${para}` } }));
  const t = performance.now();
  const facts = normalize(rows as never);
  expect(performance.now() - t).toBeLessThan(2000);
  expect(facts.faults.filter((f) => f.includes("did you mean"))).toEqual([]);
  expect(facts.faults.some((f) => f.includes("unknown state"))).toBe(true);
});

test("a near miss is still offered", () => {
  const facts = normalize([{ source: "r.md", line: 1, section: "", cells: { id: "A-1", what: "w", state: "clsoed" } }] as never);
  expect(facts.faults.join("\n")).toContain('did you mean "closed"?');
});
