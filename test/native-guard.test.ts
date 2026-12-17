// NS-632: parity compares bytes, not which kernel answered; the native guard fails when a read the baseline records native is handed over.
import { expect, test } from "bun:test";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASELINE, main, observe, regressions, type Observed } from "../scripts/native-guard.ts";

const crates = join(import.meta.dir, "../crates");
const built = join(import.meta.dir, "../target/release/hsr");
const newest = (dir: string): number => Math.max(0, ...readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs)));
// A built hsr older than its sources predates what is asserted here (see parity-once.test.ts): not run against one.
const fresh = existsSync(built) && statSync(built).mtimeMs >= newest(crates);
const live = fresh ? test : test.skip;

test("a read the baseline records native and that is now handed over is a regression; the other way is not", () => {
  const baseline: Observed = { r: { a: "native", b: "native", c: "handed-over" } };
  expect(regressions({ r: { a: "native", b: "handed-over", c: "native" } }, baseline)).toEqual(["r: hs b is handed to the TypeScript hs (the baseline records it native)"]);
  expect(regressions({}, baseline)).toHaveLength(2);
  expect(regressions({ r: { a: "native", b: "native", c: "handed-over" } }, baseline)).toEqual([]);
});

live("an unknown key hands the read over, and the guard fails on it", async () => {
  const root = mkdtempSync(join(tmpdir(), "native-guard-"));
  try {
    cpSync(join(import.meta.dir, "../examples/orchard"), root, { recursive: true });
    const reads = ["register --json", "atlas --json"];
    const baseline: Observed = { orchard: observe(built, root, reads) };
    expect(baseline.orchard).toEqual({ "register --json": "native", "atlas --json": "native" });
    appendFileSync(join(root, ".haystack"), "\n[register]\nmystery_key = 1\n");
    const now: Observed = { orchard: observe(built, root, reads) };
    expect(now.orchard).toEqual({ "register --json": "handed-over", "atlas --json": "handed-over" });
    expect(regressions(now, baseline)).toHaveLength(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

live("this repository and the Kyrie-shaped fixture are answered natively, as the baseline records", async () => {
  const baseline = JSON.parse(await Bun.file(BASELINE).text()) as Observed;
  expect(Object.keys(baseline).sort()).toEqual(["kyrie", "needlestack"]);
  expect(await main([built])).toBe(0);
}, 60_000);
