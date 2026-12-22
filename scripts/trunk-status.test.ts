import { expect, test } from "bun:test";
import { judge, type Run } from "./trunk-status.ts";

const run = (n: number, conclusion: string, status = "completed"): Run => ({ databaseId: n, headSha: `${n}`.repeat(40).slice(0, 40), status, conclusion, createdAt: `2026-12-22T1${n}:00:00Z`, url: `https://x.invalid/${n}` });

test("a run that failed since the last landing is named though a later one passed; an older one is not", () => {
  const runs = [run(5, "success"), run(4, "failure"), run(3, "success"), run(2, "failure")];
  const r = judge(runs, "2026-12-22T13:30:00Z");
  expect(r.code).toBe(0);
  expect(r.lines.slice(1)).toEqual(["failed run: https://x.invalid/4 at 44444444, and a later run passed"]);
});

test("main is red while its newest finished run failed, however old; a running or cancelled run says nothing", () => {
  const r = judge([run(6, "", "in_progress"), run(5, "cancelled"), run(4, "failure")], "2026-12-22T18:00:00Z");
  expect(r).toMatchObject({ code: 1, lines: ["main is red at 44444444", "failed run: https://x.invalid/4 at 44444444"] });
  expect(judge([run(6, "", "in_progress")], "").code).toBe(2);
});
