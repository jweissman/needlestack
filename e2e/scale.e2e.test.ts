// NS-325: the scale bench's repositories are real ones hs reads completely; otherwise its timings mean nothing.

import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { synthetic } from "../scripts/scale.ts";

const root = synthetic(300, 5);
afterAll(() => rmSync(root, { recursive: true, force: true }));
const HS = join(import.meta.dir, "../apps/haystack/src/cli.ts");
const hs = (...a: string[]) => Bun.spawnSync([process.execPath, HS, "--root", root, ...a], { cwd: root, stdout: "pipe", stderr: "pipe" });

test("a synthetic register of N items reads whole: every item, a clean lint, every pin holding, an atlas rollup of all of them (NS-325)", () => {
  const stats = JSON.parse(hs("stats", "--json").stdout.toString());
  expect(stats.register.total).toBe(300);
  expect(hs("lint").exitCode).toBe(0);
  const v = hs("verify", "--pure");
  expect(v.exitCode).toBe(0);
  const atlas = JSON.parse(hs("atlas", "--json").stdout.toString());
  expect(atlas.totals.items).toBe(300);
  expect(atlas.totals.pins).toBe(90);
});
