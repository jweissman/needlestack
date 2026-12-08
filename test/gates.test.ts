// Each app is gated on its own tests (NS-342): every test file in the repository is counted by exactly one app's
// tests ratchet, so a new test directory is never left ungated, and none is counted twice.

import { expect, test } from "bun:test";
import { summed } from "../apps/needle/src/dashboard.ts";

const config = Bun.TOML.parse(await Bun.file(".haystack").text()) as { ratchet: Record<string, { command: string }> };

test("every test file is counted by exactly one app's tests ratchet (NS-342)", () => {
  const sets = Object.entries(config.ratchet)
    .filter(([n]) => n.startsWith("tests_"))
    .map(([n, r]) => [n, /bun test (.*?) 2>&1/.exec(r.command)![1]!.split(" ").map((p) => p.replace(/^\.\//, ""))] as const);
  // Bun reads a bare word as a substring of the path ("test" is every test file); a path starts with ./ .
  for (const [, r] of Object.entries(config.ratchet).filter(([n]) => n.startsWith("tests_"))) for (const p of /bun test (.*?) 2>&1/.exec(r.command)![1]!.split(" ")) expect(p).toStartWith("./");
  expect(sets.map(([n]) => n).sort()).toEqual(["tests_haystack", "tests_needle", "tests_pals"]);
  const files = [...new Bun.Glob("**/*.test.ts").scanSync({ cwd: "." })].filter((f) => !f.includes("node_modules") && !f.includes("/fixtures/"));
  expect(files.length).toBeGreaterThan(90);
  for (const f of files) {
    const owners = sets.filter(([, paths]) => paths.some((p) => f.startsWith(p))).map(([n]) => n);
    expect({ f, owners: owners.length }).toEqual({ f, owners: 1 });
  }
});

test("the dashboard adds a split ratchet's parts: tests_haystack and tests_pals are the tests (NS-342)", () => {
  const r = (name: string, reading: number, baseline: number, values: number[]) => ({ name, reading, baseline, values });
  expect(summed([r("tests_haystack", 269, 269, [260, 269]), r("tests_pals", 95, 95, [90, 94, 95])], "tests")).toEqual({ name: "tests", reading: 364, baseline: 364, values: [354, 364] });
  expect(summed([r("tests", 3, 3, [])], "tests")?.reading).toBe(3);
  expect(summed([], "tests")).toBeUndefined();
});
