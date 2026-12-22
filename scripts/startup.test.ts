import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fastest, loadedWith } from "./startup.ts";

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

test("a command that fails is an error, never a fast start", () => {
  expect(() => fastest({ bad: ["false"] }, 1)).toThrow("exited 1");
  expect(fastest({ good: ["true"] }, 2).good).toBeGreaterThan(0);
});
