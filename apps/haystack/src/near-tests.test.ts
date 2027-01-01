import { expect, test } from "bun:test";
import { besideTests, nearTests } from "./near-tests.ts";

const files = ["package.json", "packages/lang/package.json", "packages/lang/src/a.ts", "packages/lang/test/exports.test.ts", "packages/lang/test/a.test.ts", "src/b.ts", "src/c.ts", "test/b.test.ts", "test/c.test.ts"];
const tests = files.filter((f) => f.includes(".test."));
const graph = new Map([["packages/lang/test/a.test.ts", ["packages/lang/src/a.ts"]], ["src/b.ts", ["packages/lang/src/a.ts"]], ["src/c.ts", ["src/b.ts"]], ["test/b.test.ts", ["src/b.ts"]], ["test/c.test.ts", ["src/c.ts"]]]);
const near = (changed: string[], reached: string[], ms = new Map<string, number>()) =>
  nearTests({ changed: new Set(changed), reached, beside: besideTests({ changed, tests, files, ms, workers: 2 }).keys(), graph });

test("close to a change are the tests it holds, those that import it, and its package's own, which may find their files another way (NS-1174)", () => {
  // exports.test.ts lists a folder: no import leads to it. What is reached through other files is counted, and not run.
  expect(near(["packages/lang/src/a.ts"], ["packages/lang/test/a.test.ts", "test/b.test.ts", "test/c.test.ts"])).toEqual({
    near: ["packages/lang/test/a.test.ts", "packages/lang/test/exports.test.ts"],
    further: ["test/b.test.ts", "test/c.test.ts"],
  });
  expect(near(["src/b.ts", "test/c.test.ts"], ["test/b.test.ts", "test/c.test.ts"])).toEqual({ near: ["test/b.test.ts", "test/c.test.ts"], further: [] });
});

test("a package whose tests take long is not run whole for a change of it, and the repository itself is no package", () => {
  const ms = new Map([["packages/lang/test/exports.test.ts", 90_000]]);
  expect(near(["packages/lang/src/a.ts"], ["packages/lang/test/a.test.ts"], ms).near).toEqual(["packages/lang/test/a.test.ts"]);
  expect(near(["README.md"], [])).toEqual({ near: [], further: [] });
});
