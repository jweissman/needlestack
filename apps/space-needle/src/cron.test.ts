import { expect, test } from "bun:test";
import { isDue, matches, nextAfter, parseCron } from "./cron.ts";

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);

test("daily at nine", () => {
  const c = parseCron("0 9 * * *");
  expect(nextAfter(c, at(2026, 11, 30, 10, 0))).toEqual(at(2026, 12, 1, 9, 0));
  expect(nextAfter(c, at(2026, 11, 30, 8, 59))).toEqual(at(2026, 11, 30, 9, 0));
});

test("steps, ranges and lists", () => {
  const c = parseCron("*/15 9-17 * * 1-5");
  expect(matches(c, at(2026, 11, 30, 9, 45))).toBe(true); // Monday
  expect(matches(c, at(2026, 11, 30, 9, 50))).toBe(false);
  expect(matches(c, at(2026, 11, 29, 10, 0))).toBe(false); // Sunday
  expect(matches(parseCron("0 0 * * 7"), at(2026, 11, 29))).toBe(true); // 7 is Sunday too
});

test("restricted day-of-month and day-of-week OR together", () => {
  const c = parseCron("0 0 1 * 1");
  expect(matches(c, at(2026, 12, 1))).toBe(true); // the 1st, a Tuesday
  expect(matches(c, at(2026, 12, 7))).toBe(true); // a Monday
  expect(matches(c, at(2026, 12, 8))).toBe(false);
});

test("missed occurrences coalesce into one due run", () => {
  const c = parseCron("0 9 * * *");
  expect(isDue(c, at(2026, 11, 30, 10), at(2026, 12, 1, 8, 59))).toBe(false);
  expect(isDue(c, at(2026, 11, 30, 10), at(2026, 12, 3, 12))).toBe(true);
  expect(isDue(c, at(2026, 12, 3, 12), at(2026, 12, 3, 12, 30))).toBe(false);
});

test("malformed expressions are rejected", () => {
  expect(() => parseCron("0 9 * *")).toThrow("5 fields");
  expect(() => parseCron("61 * * * *")).toThrow("bad cron field");
  expect(() => parseCron("*/0 * * * *")).toThrow("bad cron field");
});
