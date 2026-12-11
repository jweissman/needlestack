import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// NS-495: the cache file is shared by every lane.
test("two writers interleaved keep both entries, and a reader never sees a partial file", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  try {
    writeFileSync(join(root, "a.ts"), "x");
    const opts = { root, revision: "r1" };
    // A starts (its read of the cache is behind it), B finishes while A computes, then A writes.
    const a = cached(opts, "metric:a", "count", ["*.ts"], async () => {
      await cached(opts, "metric:b", "count", ["*.ts"], async () => "b");
      return "a";
    });
    expect((await a).result).toBe("a");
    expect(await cached(opts, "metric:a", "count", ["*.ts"], async () => "again")).toMatchObject({ result: "a", cached: true });
    expect(await cached(opts, "metric:b", "count", ["*.ts"], async () => "again")).toMatchObject({ result: "b", cached: true });

    // A reader polling while a writer replaces a large file only ever parses a whole one; no temp file is left behind.
    const dirPath = join(root, ".git", "haystack");
    let done = false;
    const writer = (async () => {
      for (let i = 0; i < 40; i++) await cached({ ...opts, fresh: true }, `metric:w${i % 5}`, `c${i}`, ["*.ts"], async () => "x".repeat(200_000));
      done = true;
    })();
    let reads = 0;
    while (!done) {
      try {
        JSON.parse(readFileSync(join(dirPath, "cache.json"), "utf8"));
        reads++;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      await Bun.sleep(0);
    }
    await writer;
    expect(reads).toBeGreaterThan(0);
    expect(readdirSync(dirPath).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
