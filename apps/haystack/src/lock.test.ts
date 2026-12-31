// NS-1139: a writer at work keeps its lock however long it takes, and lets go only of its own.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lockPath, withLock } from "./lock.ts";

const root = mkdtempSync(join(tmpdir(), "hs-lock-"));
Bun.spawnSync(["git", "init", "-q"], { cwd: root });
afterAll(() => rmSync(root, { recursive: true, force: true }));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a holder that takes longer than the limit keeps its lock while it works: never two writers at once", async () => {
  let inside = 0;
  let most = 0;
  const work = (ms: number) => withLock(root, "slow", async () => {
    most = Math.max(most, ++inside);
    await wait(ms);
    inside--;
  }, { ttlMs: 400 });
  const first = work(1_500);
  await wait(50);
  await Promise.all([first, work(200), work(50)]);
  expect(most).toBe(1);
}, 20_000);

test("a lock that was broken and is another's now is not removed by who held it before", async () => {
  const path = lockPath(root, "taken");
  await withLock(root, "taken", async () => writeFileSync(path, "another's"));
  expect(readFileSync(path, "utf8")).toBe("another's");
});

test("a lock whose holder stopped saying that it works is broken, though a process has its number", async () => {
  const path = lockPath(root, "left");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ pid: process.pid, at: Date.now() - 60_000 }));
  await wait(300);
  expect(await withLock(root, "left", async () => "in", { ttlMs: 200 })).toBe("in");
});
