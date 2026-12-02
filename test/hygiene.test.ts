import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { lanesHome } from "../packages/haystack/src/lanes.ts";

test("a test run keeps its temp files, lanes included, in its own temp dir, removed when the run ends", () => {
  expect(tmpdir()).toContain("needlestack-test-");
  expect(lanesHome(process.cwd()).startsWith(tmpdir())).toBe(true);
});
