import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, renameSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cached, fileHashes, inputsKey, passFor, recordedResult, series, sparkline, ttlMs, type Reading } from "./measure.ts";
import { providerKey } from "./providers.ts";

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

test("a file under node_modules is an input where a pattern names it, there or not yet, and not where one only reaches it (NS-1056)", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-"));
  try {
    const at = "node_modules/.cache/tool/runs.json";
    mkdirSync(join(root, "node_modules/.cache/tool"), { recursive: true });
    writeFileSync(join(root, "a.json"), "{}");
    const key = async () => [await inputsKey(root, "c", [at]), await inputsKey(root, "c", ["node_modules/.cache/tool/*"]), await inputsKey(root, "c", ["**/*.json"])];
    const seen = [await key()];
    for (const text of ["pass", "fail"]) {
      writeFileSync(join(root, at), text);
      seen.push(await key());
    }
    expect(seen.map(([named]) => named).filter((k, i, all) => all.indexOf(k) === i)).toHaveLength(3);
    expect(seen.map(([, below]) => below).filter((k, i, all) => all.indexOf(k) === i)).toHaveLength(3);
    expect(new Set(seen.map(([, , reached]) => reached)).size).toBe(1);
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
    const check = (fresh = false) => cached({ root, revision: "r1", fresh }, "metric:m", "count", { inputs: ["*.ts"] }, async () => ++runs);
    expect(await check()).toMatchObject({ result: 1, cached: false });
    expect(await check()).toMatchObject({ result: 1, cached: true });
    writeFileSync(join(root, "a.ts"), "y");
    expect(await check()).toMatchObject({ result: 2, cached: false });
    expect(await check(true)).toMatchObject({ result: 3, cached: false });
    // Without declared inputs nothing is cached.
    expect((await cached({ root, revision: "r1" }, "metric:n", "count", {}, async () => 9)).cached).toBe(false);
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
    const a = cached(opts, "metric:a", "count", { inputs: ["*.ts"] }, async () => {
      await cached(opts, "metric:b", "count", { inputs: ["*.ts"] }, async () => "b");
      return "a";
    });
    expect((await a).result).toBe("a");
    expect(await cached(opts, "metric:a", "count", { inputs: ["*.ts"] }, async () => "again")).toMatchObject({ result: "a", cached: true });
    expect(await cached(opts, "metric:b", "count", { inputs: ["*.ts"] }, async () => "again")).toMatchObject({ result: "b", cached: true });

    // A reader polling while a writer replaces a large file only ever parses a whole one; no temp file is left behind.
    const dirPath = join(root, ".git", "haystack");
    let done = false;
    const writer = (async () => {
      for (let i = 0; i < 40; i++) await cached({ ...opts, fresh: true }, `metric:w${i % 5}`, `c${i}`, { inputs: ["*.ts"] }, async () => "x".repeat(200_000));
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

test("a kept result stands in for a run only as its rule allows, and says why (NS-298)", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-rule-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  const was = process.env.NS298_CITY;
  try {
    writeFileSync(join(root, "a.ts"), "x");
    const opts = { root, revision: "r1" };
    let runs = 0;
    const run = async () => ++runs;
    // The environment it reads: another value is another result, an unset one is a value too, and no value is written down.
    const env = { inputs: ["*.ts"], cache_env: ["NS298_CITY"] };
    process.env.NS298_CITY = "a-secret-town";
    expect((await cached(opts, "measure:e", "count", env, run)).cached).toBe(false);
    expect(await cached(opts, "measure:e", "count", env, run)).toMatchObject({ result: 1, cached: true, why: "its declared inputs and $NS298_CITY are unchanged" });
    expect(readFileSync(join(root, ".git/haystack/cache.json"), "utf8")).not.toContain("a-secret-town");
    delete process.env.NS298_CITY;
    expect(await cached(opts, "measure:e", "count", env, run)).toMatchObject({ result: 2, cached: false });
    // A length of time, with no files: what a check asks of the world outside.
    const ttl = { cache_ttl: "10m" };
    expect((await cached(opts, "measure:t", "ask", ttl, run)).cached).toBe(false);
    expect((await cached(opts, "measure:t", "ask", ttl, run)).why).toMatch(/^it ran at \d{4}-\S+Z and is kept for 10m$/);
    const file = join(root, ".git/haystack/cache.json");
    const kept = JSON.parse(readFileSync(file, "utf8"));
    for (const [k, e] of Object.entries(kept) as [string, { at: string }][]) if (k.startsWith("measure:t@")) e.at = new Date(Date.now() - 11 * 60_000).toISOString();
    writeFileSync(file, JSON.stringify(kept));
    expect(await cached(opts, "measure:t", "ask", ttl, run)).toMatchObject({ result: 4, cached: false });
    expect(await recordedResult<number>(opts, "measure:t", "ask", { cache_ttl: "soon" })).toBeUndefined();
    expect([ttlMs("30s"), ttlMs("7d"), ttlMs("0m"), ttlMs("ten")]).toEqual([30_000, 604_800_000, undefined, undefined]);
  } finally {
    if (was === undefined) delete process.env.NS298_CITY;
    else process.env.NS298_CITY = was;
    rmSync(root, { recursive: true, force: true });
  }
});

test("a check that could not run is never kept: the next run tries again (NS-298)", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-error-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  try {
    writeFileSync(join(root, "a.ts"), "x");
    const opts = { root, revision: "r1" };
    const rule = { inputs: ["*.ts"] };
    expect((await cached(opts, "pin:p", "c", rule, async () => ({ holds: false, error: "timed out after 1s" }))).cached).toBe(false);
    expect(await cached(opts, "pin:p", "c", rule, async () => ({ holds: true }))).toMatchObject({ result: { holds: true }, cached: false });
    // A failure is a result: it is kept, as before.
    expect((await cached(opts, "pin:q", "c", rule, async () => ({ holds: false }))).cached).toBe(false);
    expect((await cached(opts, "pin:q", "c", rule, async () => ({ holds: true }))).result).toEqual({ holds: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a pass earned in a linked worktree is found in the checkout it came from: .git is no input, file or directory (NS-701)", async () => {
  const base = mkdtempSync(join(tmpdir(), "hs-worktree-key-"));
  try {
    const root = join(base, "main");
    const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-C", root, ...a]);
    Bun.spawnSync(["git", "init", "-q", root]);
    writeFileSync(join(root, "a.txt"), "a");
    git("add", "-A");
    git("commit", "-qm", "one");
    git("worktree", "add", "-q", "--detach", join(base, "lane"));
    const key = async (at: string) => (await passFor(at, "suite", "bun test", ["**"], "1")).digest;
    expect(await key(join(base, "lane"))).toBe(await key(root));
    expect(await key(root)).toStartWith("1:");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("inputs that match no file (a mistyped or renamed path) keep nothing: the check runs every time", async () => {
  const root = mkdtempSync(join(tmpdir(), "measure-nothing-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  try {
    let runs = 0;
    const check = () => cached({ root, revision: "r1" }, "ratchet:r", "count", { inputs: ["scr/**"] }, async () => ++runs);
    expect([(await check()).result, (await check()).result]).toEqual([1, 2]);
    expect(await recordedResult({ root, revision: "r1" }, "ratchet:r", "count", { inputs: ["scr/**"] })).toBeUndefined();
    // A provider's result is kept under the same key: none, so its command runs again too.
    expect(await providerKey(root, "p", { command: "count", inputs: ["scr/**"] }, "r1")).toBeUndefined();
    await Bun.write(join(root, "scr/a.txt"), "a");
    expect([(await check()).result, (await check()).result]).toEqual([3, 3]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
