import { expect, test } from "bun:test";
import { shell } from "./shell.ts";
import { TheirFails } from "./their-fails.ts";

const said = (text: string) => {
  const t = new TheirFails();
  text.split("\n").forEach((l) => t.read(l));
  return t.said();
};
const RULE = "=".repeat(70);

test("each runner's failed tests are said as bun says them: the error, then the test by name (NS-1129)", () => {
  expect(said(`FE\n${RULE}\nERROR: test_c (test_o.T.test_c)\n${"-".repeat(70)}\nTraceback (most recent call last):\n  File "t.py", line 8, in test_c\n    raise ValueError("no")\nValueError: no\n\n${RULE}\nFAIL: test_a (test_o.T.test_a)\n${"-".repeat(70)}\nTraceback (most recent call last):\n    self.assertEqual(8500, 9000)\n    ~~~~~~~~^^^^^^^\nAssertionError: 8500 != 9000\n\nFAILED (failures=1, errors=1)`))
    .toEqual(["error: ValueError: no", "(fail) test_c (test_o.T.test_c)", "error: AssertionError: 8500 != 9000", "(fail) test_a (test_o.T.test_a)"]);
  expect(said("=== short test summary info ===\nFAILED tests/test_o.py::T::test_a - AssertionError: 1 != 2\n1 failed in 0.02s")).toEqual(["error: AssertionError: 1 != 2", "(fail) tests/test_o.py::T::test_a"]);
  expect(said("✖ sells one (1.18ms)\n✔ ok (0.1ms)\nℹ fail 1\n\n✖ failing tests:\n\ntest at x.test.js:1:50\n✖ sells one (1.18ms)\n  AssertionError [ERR_ASSERTION]: 1 == 2\n      at Test.run (node:internal)"))
    .toEqual(["error: AssertionError [ERR_ASSERTION]: 1 == 2", "(fail) sells one"]);
  expect(said("--- FAIL: TestSell (0.00s)\n    till_test.go:12: got 1, want 2\nFAIL\nexit status 1")).toEqual(["error: till_test.go:12: got 1, want 2", "(fail) TestSell"]);
  expect(said("test tests::sells ... FAILED\n\nfailures:\n\n---- tests::sells stdout ----\n\nthread 'tests::sells' panicked at src/lib.rs:9:9:\nassertion `left == right` failed\n  left: 1"))
    .toEqual(["error: assertion `left == right` failed", "(fail) tests::sells"]);
  expect(said(" FAIL  src/till.test.ts > till > sells one\nAssertionError: expected 1 to be 2")).toEqual(["error: AssertionError: expected 1 to be 2", "(fail) src/till.test.ts > till > sells one"]);
  expect(said("  ● till › sells one\n\n    expect(received).toBe(expected)")).toEqual(["(fail) till › sells one"]);
  expect(said("ok 1 - adds\nnot ok 2 - sells one")).toEqual(["(fail) sells one"]);
});

test("what is no failed test is none: a log's ERROR, a list, and any of it in a run that passed or that bun made", async () => {
  expect(said("ERROR: could not connect\nFAILED (failures=1)\nFAIL\n● one thing\n1 passed")).toEqual([]);
  const run = (command: string) => shell(command, import.meta.dir, {});
  expect((await run("echo 'FAIL: greets by name'; exit 1")).fails).toEqual(["(fail) greets by name"]);
  expect((await run("echo 'FAIL: greets by name'")).fails).toBeUndefined();
  expect((await run("echo 'FAIL: printed by a test'; echo '(fail) the one that failed'; exit 1")).fails).toEqual(["FAIL: printed by a test", "(fail) the one that failed"]);
});
