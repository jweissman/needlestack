import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASELINE, fastest, limitIn, loadedWith, overBaseline } from "./startup.ts";

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "startup-"));
  writeFileSync(join(dir, "a.ts"), '#!/usr/bin/env bun\nimport { b } from "./b.ts";\nimport type { T } from "./types.ts";\nexport const later = () => import("./later.ts");\nb();\n');
  writeFileSync(join(dir, "b.ts"), 'import { Database } from "bun:sqlite";\nimport "./a.ts";\nexport const b = () => Database;\n');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("what loads with a program is its static imports and theirs: not types, not what it imports later", () => {
  expect([...loadedWith(join(dir, "a.ts"))]).toEqual([join(dir, "a.ts"), join(dir, "b.ts"), "bun:sqlite"]);
});

test("no command loads the warehouse, SQLite or the current-state tables before it runs", () => {
  const src = join(import.meta.dir, "../apps/haystack/src");
  const loaded = loadedWith(join(src, "cli.ts"));
  expect(loaded.size).toBeGreaterThan(50);
  for (const m of ["warehouse.ts", "fact-reports.ts", "current.ts", "mirror.ts", "proofs.ts"]) expect(loaded).not.toContain(join(src, m));
  expect(loaded).not.toContain("bun:sqlite");
});

test("hs starts with no more modules than a release allows: told in a lane, not first at the release", () => {
  const most = Number(readFileSync(join(import.meta.dir, "../.haystack"), "utf8").match(/^\s*"measure:startup_modules <= (\d+)"/m)![1]);
  const loaded = [...loadedWith(join(import.meta.dir, "../apps/haystack/src/cli.ts"))].filter((m) => m.startsWith("/"));
  expect(loaded.length).toBeLessThanOrEqual(most);
});

test("a command that fails is an error, never a fast start", () => {
  expect(() => fastest({ bad: ["false"] }, 1)).toThrow("exited 1");
  expect(fastest({ good: ["true"] }, 2).good).toBeGreaterThan(0);
});

test("startup is read against its own platform's baseline, and the release gate's limit still catches a binary without bytecode on either", () => {
  const limit = limitIn(readFileSync(join(import.meta.dir, "../.haystack"), "utf8"));
  for (const [platform, without] of [["darwin", 3.7], ["linux", 22]] as const) {
    expect(overBaseline(BASELINE[platform]!, platform)).toBe(1);
    expect(overBaseline(without, platform)).toBeGreaterThan(limit);
  }
  expect(overBaseline(4.88, "linux")).toBeLessThan(limit);
  expect(() => overBaseline(1, "plan9")).toThrow("no startup baseline for plan9");
  expect(() => limitIn("")).toThrow("no measure:startup limit");
});
