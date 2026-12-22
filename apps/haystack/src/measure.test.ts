import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, renameSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cached, fileHashes, inputsKey, series, sparkline, type Reading } from "./measure.ts";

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

test("NS-530: the stat memo answers what a cold read would: an edit changes the key, a touch does not, a new file does", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  const memo = join(root, ".git", "haystack");
  // The key with no memo at all: what every read computed before NS-530 kept one.
  const cold = async () => {
    rmSync(join(memo, "inputs-sets.json"), { force: true });
    rmSync(join(memo, "inputs-files.json"), { force: true });
    return inputsKey(root, "count", ["**/*.md"]);
  };
  try {
    writeFileSync(join(root, "a.md"), "one");
    writeFileSync(join(root, "b.md"), "two");
    const k1 = await inputsKey(root, "count", ["**/*.md"]);
    expect(existsSync(join(memo, "inputs-sets.json"))).toBe(true);
    expect(await inputsKey(root, "count", ["**/*.md"])).toBe(k1);
    expect(await cold()).toBe(k1);

    // Touched, not changed: the stat differs, the content hash does not, so the key holds.
    const later = new Date(Date.now() + 5000);
    utimesSync(join(root, "a.md"), later, later);
    expect(await inputsKey(root, "count", ["**/*.md"])).toBe(k1);

    // One file edited: only it is read again, and the key is the one a cold read gives.
    writeFileSync(join(root, "b.md"), "two, edited");
    const k2 = await inputsKey(root, "count", ["**/*.md"]);
    expect(k2).not.toBe(k1);
    expect(await cold()).toBe(k2);

    // A new file joins the set.
    writeFileSync(join(root, "c.md"), "three");
    const k3 = await inputsKey(root, "count", ["**/*.md"]);
    expect(k3).not.toBe(k2);
    expect(k3.startsWith("3:")).toBe(true);
    expect(await cold()).toBe(k3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("NS-550: the kept file list follows adds, removals, renames and new directories, and a key matches a cold read", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  const memo = join(root, ".git", "haystack");
  const key = () => inputsKey(root, "count", ["doc/**", "scripts/x*.ts"]);
  const cold = async () => {
    for (const f of ["inputs-sets.json", "inputs-files.json", "inputs-lists.json"]) rmSync(join(memo, f), { force: true });
    return key();
  };
  try {
    mkdirSync(join(root, "doc", "a"), { recursive: true });
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "doc", "a", "one.md"), "one");
    writeFileSync(join(root, "scripts", "x1.ts"), "x1");
    writeFileSync(join(root, "scripts", "y.ts"), "not an input");
    const k1 = await key();
    expect(existsSync(join(memo, "inputs-lists.json"))).toBe(true);
    expect(k1.startsWith("2:")).toBe(true);
    expect(await key()).toBe(k1);

    writeFileSync(join(root, "doc", "a", "two.md"), "two"); // added beside
    const k2 = await key();
    expect(k2.startsWith("3:")).toBe(true);
    expect(await cold()).toBe(k2);

    mkdirSync(join(root, "doc", "a", "deep"));
    writeFileSync(join(root, "doc", "a", "deep", "three.md"), "three"); // added in a new directory
    const k3 = await key();
    expect(k3.startsWith("4:")).toBe(true);
    expect(await cold()).toBe(k3);

    renameSync(join(root, "doc", "a", "two.md"), join(root, "doc", "a", "deep", "two.md")); // renamed
    const k4 = await key();
    expect(k4).not.toBe(k3);
    expect(await cold()).toBe(k4);

    writeFileSync(join(root, "scripts", "x2.ts"), "x2"); // a non-recursive pattern's directory
    rmSync(join(root, "doc", "a", "one.md")); // removed
    const k5 = await key();
    expect(k5.startsWith("4:")).toBe(true);
    expect(await cold()).toBe(k5);
    writeFileSync(join(root, "scripts", "y2.ts"), "still not an input");
    expect(await key()).toBe(k5);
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

test("NS-667: a file's kept hash is used while its stat is the same, never after an edit, and one just written is not kept", () => {
  const root = mkdtempSync(join(tmpdir(), "measure-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    const path = join(root, "a.txt");
    const at = (s: number) => utimesSync(path, new Date(Date.now() - s * 1000), new Date(Date.now() - s * 1000));
    const memo = join(root, ".git", "haystack", "inputs-files.json");
    const hash = () => {
      const h = fileHashes(root);
      const sum = h.of("a.txt", statSync(path, { bigint: true }));
      h.keep();
      return sum;
    };
    writeFileSync(path, "one");
    const one = hash();
    expect(existsSync(memo)).toBe(false);
    at(60);
    expect(hash()).toBe(one);
    expect(JSON.parse(readFileSync(memo, "utf8")).files["a.txt"][1]).toBe(one);
    // The kept answer is what is used: a mark put in the memo comes back.
    writeFileSync(memo, readFileSync(memo, "utf8").replace(one, "kept"));
    expect(hash()).toBe("kept");
    writeFileSync(path, "two"); // the same size
    expect(hash()).not.toBe("kept");
    expect(hash()).not.toBe(one);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
