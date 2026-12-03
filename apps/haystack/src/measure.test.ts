import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cached, inputsKey, series, sparkline, type Reading } from "./measure.ts";

test("inputs key follows file contents and the command, not timestamps", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-"));
  try {
    writeFileSync(join(root, "a.ts"), "one");
    const k1 = await inputsKey(root, "wc -l", ["*.ts"]);
    expect(await inputsKey(root, "wc -l", ["*.ts"])).toBe(k1);
    expect(await inputsKey(root, "wc -c", ["*.ts"])).not.toBe(k1);
    writeFileSync(join(root, "a.ts"), "two");
    expect(await inputsKey(root, "wc -l", ["*.ts"])).not.toBe(k1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a check runs again only when its inputs change, or when fresh", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  try {
    writeFileSync(join(root, "a.ts"), "x");
    let runs = 0;
    const check = (fresh = false) => cached({ root, revision: "r1", fresh }, "metric:m", "count", ["*.ts"], async () => ++runs);
    expect(await check()).toMatchObject({ result: 1, cached: false });
    expect(await check()).toMatchObject({ result: 1, cached: true });
    writeFileSync(join(root, "a.ts"), "y");
    expect(await check()).toMatchObject({ result: 2, cached: false });
    expect(await check(true)).toMatchObject({ result: 3, cached: false });
    // Without declared inputs nothing is cached.
    expect((await cached({ root, revision: "r1" }, "metric:n", "count", undefined, async () => 9)).cached).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("series keeps one value per revision so cached re-reads do not flatten a trend", () => {
  const r = (revision: string, value: number, at: string): Reading => ({ kind: "measure", name: "m", revision, value, at, cached: false });
  expect(series([r("a", 1, "1"), r("a", 1, "2"), r("b", 3, "3"), r("c", 2, "4")]).map((x) => x.value)).toEqual([1, 3, 2]);
  expect(sparkline([1, 3, 2])).toBe("▁█▅");
  expect(sparkline([5, 5])).toBe("▄▄");
});
