// What docs/specification.md says of outcomes, over every sequence of up to five verdicts and not by example.
import { expect, test } from "bun:test";
import { judgeTrace, outcomeOf, outcomeRow, type Outcome } from "./evidence.ts";

const ALL: Outcome[] = ["holds", "unknown", "fails"]; // each worse than the one before it
const sequences = (most: number): Outcome[][] => (most ? sequences(most - 1).flatMap((s) => (s.length === most - 1 ? [s, ...ALL.map((o) => [...s, o])] : [s])) : [[]]);
const together = (s: Outcome[]) => outcomeOf(s.map((outcome) => ({ outcome })));
const worst = (s: Outcome[]) => ALL[Math.max(0, ...s.map((o) => ALL.indexOf(o)))]!;

test("the outcome of several verdicts is the worst of them, in whatever order they stand and however often", () => {
  const every = sequences(5);
  expect(every.length).toBe(364);
  for (const s of every) for (const same of [s, s.toReversed(), s.toSorted(), [...s, ...s], ["holds" as const, ...s]]) expect([same, together(same)]).toEqual([same, worst(s)]);
});

test("a gate that stops at the first that does not hold has that one's outcome, and only what holds exits 0", () => {
  for (const s of sequences(5).filter((s) => s.length)) {
    const stop = s.findIndex((o) => o !== "holds");
    const ran = (stop < 0 ? s : s.slice(0, stop + 1)).map((outcome, position) => ({ position, outcome }));
    expect([s, judgeTrace(s.length, { mode: "fail-fast", ran }).outcome]).toEqual([s, s[stop] ?? "holds"]);
  }
  expect(ALL.map((o) => outcomeRow(o).exit)).toEqual([0, 1, 1]);
});
