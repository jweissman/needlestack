import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { lanesHome } from "../apps/haystack/src/lanes.ts";

test("a test run keeps its temp files, lanes included, in its own temp dir, removed when the run ends", () => {
  expect(tmpdir()).toContain("needlestack-test-");
  expect(lanesHome(process.cwd()).startsWith(tmpdir())).toBe(true);
});

test("no group that a machine may skip has a hook inside: bun counts that as a test more, and the number of tests is held", async () => {
  const wrong: string[] = [];
  for (const f of new Bun.Glob("{apps,packages,scripts,test,e2e}/**/*.test.ts").scanSync(".")) {
    if (f.includes("node_modules")) continue;
    const text = await Bun.file(f).text();
    for (const m of text.matchAll(/^describe\.skipIf\([\s\S]*?\n\}(?:, \d+)?\);$/gm)) if (/^ {2}(before|after)(All|Each)\(/m.test(m[0])) wrong.push(f);
  }
  expect(wrong).toEqual([]);
});
