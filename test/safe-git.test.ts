import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertUnderTmp, safeGit } from "./safe-git.ts";

test("safeGit runs in a temp dir and refuses the checkout the test runs from", () => {
  const d = mkdtempSync(join(tmpdir(), "safe-git-"));
  safeGit(d, "init", "-q");
  expect(safeGit(d, "rev-parse", "--is-inside-work-tree")).toBe("true");
  expect(() => safeGit(process.cwd(), "add", "-A")).toThrow("not under the test temp dir");
  expect(() => assertUnderTmp(tmpdir())).toThrow("not under");
  expect(() => assertUnderTmp(join(d, "nope"))).toThrow("not an existing directory");
  expect(() => assertUnderTmp("OR-5: lane on lane/OR-5")).toThrow();
});
