import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planChange, type Change } from "./adapters.ts";
import { breakStale, lockPath, withLock } from "./lock.ts";
import { addNote, applyTriage, readNotes } from "./notes.ts";
import { commitChange, seeRegister } from "./register-write.ts";
import { readRegister } from "./register.ts";

let root: string;
const REG = "| id | what | status | pri |\n|---|---|---|---|\n| ITEM-1 | First thing | open (2026-11-20): acceptance: one test | P1 |\n";
const config = { register: { sources: ["register.md"] } };
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-write-"));
  writeFileSync(join(root, "register.md"), REG);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** The path `hs register add/set --apply` takes, with a seam between planning and writing. */
async function change(c: Change, between: () => Promise<void> = async () => {}) {
  const seen = await seeRegister(root, config);
  const plan = await planChange(root, config, c);
  await between();
  return commitChange(root, config, c, plan, seen);
}

test("two adds that planned from the same read both survive, with distinct ids reported", async () => {
  let bPlanned!: () => void;
  const bReady = new Promise<void>((r) => (bPlanned = r));
  let aDone!: () => void;
  const aFinished = new Promise<void>((r) => (aDone = r));
  const a = change({ op: "add", item: { what: "Alpha" } }, () => bReady).finally(aDone);
  const b = change({ op: "add", item: { what: "Beta" } }, async () => (bPlanned(), await aFinished));
  const [pa, pb] = await Promise.all([a, b]);
  expect(pa.ids).toEqual(["ITEM-2"]);
  expect(pb.ids).toEqual(["ITEM-3"]);
  expect(pb.description).toContain("ITEM-3");
  const items = (await readRegister(root, config.register)).items;
  expect(items.map((i) => [i.id, i.what])).toEqual([["ITEM-1", "First thing"], ["ITEM-2", "Alpha"], ["ITEM-3", "Beta"]]);
});

test("a set on a row that changed underneath is refused; one on a row that did not is applied", async () => {
  let bPlanned!: () => void;
  const bReady = new Promise<void>((r) => (bPlanned = r));
  let aDone!: () => void;
  const aFinished = new Promise<void>((r) => (aDone = r));
  const a = change({ op: "set", id: "ITEM-1", fields: { pri: "P0" } }, () => bReady).finally(aDone);
  const b = change({ op: "set", id: "ITEM-1", fields: { pri: "P3" } }, async () => (bPlanned(), await aFinished));
  const [ra, rb] = await Promise.allSettled([a, b]);
  expect(ra.status).toBe("fulfilled");
  expect(rb.status).toBe("rejected");
  expect(String((rb as PromiseRejectedResult).reason)).toContain("ITEM-1 changed since it was read");
  expect((await readRegister(root, config.register)).items[0]!.pri).toBe("P0");
  // An add above moves the row's line, which is not a change to it.
  const set = change({ op: "set", id: "ITEM-1", fields: { pri: "P2" } }, async () => void (await change({ op: "add", item: { what: "Gamma" } })));
  await set;
  const items = (await readRegister(root, config.register)).items;
  expect([items.find((i) => i.id === "ITEM-1")!.pri, items.some((i) => i.what === "Gamma")]).toEqual(["P2", true]);
});

test("two notes written at once both survive, and a triage applies to what is there now", async () => {
  await Promise.all([addNote(root, {}, "first complaint", "a"), addNote(root, {}, "second complaint", "b")]);
  expect((await readNotes(root)).map((n) => n.text).sort()).toEqual(["first complaint", "second complaint"]);
  const [x, y] = await Promise.all([applyTriage(root, {}, "first", "NS-1"), addNote(root, {}, "third first complaint", "c")]);
  expect(x.marked.length).toBeGreaterThan(0);
  expect(y.note.text).toContain("third");
  expect((await readNotes(root)).length).toBe(3);
  expect((await readNotes(root)).filter((n) => n.triaged).length).toBe(x.marked.length);
});

test("a stale lock is broken with a note; a live one is respected", async () => {
  const path = lockPath(root, "register");
  await withLock(root, "register", async () => {}); // creates the directory
  const dead = Bun.spawnSync(["true"]).pid; // a pid that has exited
  writeFileSync(path, JSON.stringify({ pid: dead, at: Date.now() }));
  expect(await withLock(root, "register", async () => "got it")).toBe("got it");
  expect(existsSync(path)).toBe(false);
  // Old enough, though its pid is ours (alive): broken by TTL.
  writeFileSync(path, JSON.stringify({ pid: process.pid, at: Date.now() - 60_000 }));
  expect(await withLock(root, "register", async () => "again", { ttlMs: 1000 })).toBe("again");
  // Live and fresh: waits, then gives up.
  writeFileSync(path, JSON.stringify({ pid: process.pid, at: Date.now() }));
  await expect(withLock(root, "register", async () => "never", { waitMs: 50 })).rejects.toThrow("could not take");
  rmSync(path);
});

test("of two breakers that judged the same stale lock, the late one leaves the new holder's lock (NS-445)", async () => {
  const path = lockPath(root, "register");
  await withLock(root, "register", async () => {}); // creates the directory
  const stale = JSON.stringify({ pid: Bun.spawnSync(["true"]).pid, at: Date.now() - 60_000 });
  writeFileSync(path, stale);
  // P1 and P2 both read `stale`. P1 breaks it and takes the lock.
  expect(breakStale(path, stale)).toBe(true);
  const mine = JSON.stringify({ pid: process.pid, at: Date.now() });
  writeFileSync(path, mine);
  // P2 now acts on what it read: the lock is no longer the stale one, so it is left alone.
  expect(breakStale(path, stale)).toBe(false);
  expect(readFileSync(path, "utf8")).toBe(mine);
  // While another breaker holds the guard, no one breaks; a guard its breaker left behind clears when old.
  writeFileSync(path, stale);
  writeFileSync(`${path}.break`, "");
  expect(breakStale(path, stale)).toBe(false);
  expect(readFileSync(path, "utf8")).toBe(stale);
  const past = new Date(Date.now() - 60_000);
  utimesSync(`${path}.break`, past, past);
  expect(breakStale(path, stale)).toBe(false); // clears the old guard
  expect(breakStale(path, stale)).toBe(true); // and the next pass breaks
  expect(existsSync(`${path}.break`)).toBe(false);
  // Many processes breaking the same stale lock at once: exactly one holds at a time, and all finish.
  writeFileSync(path, stale);
  let inside = 0;
  let most = 0;
  await Promise.all(Array.from({ length: 6 }, () => withLock(root, "register", async () => {
    most = Math.max(most, ++inside);
    await new Promise((r) => setTimeout(r, 5));
    inside--;
  })));
  expect(most).toBe(1);
});

test("the lock is released when the work throws, and no temp file is left", async () => {
  await expect(withLock(root, "register", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
  expect(existsSync(lockPath(root, "register"))).toBe(false);
  await expect(change({ op: "set", id: "NOPE-9", fields: { pri: "P0" } })).rejects.toThrow();
  expect(existsSync(lockPath(root, "register"))).toBe(false);
  await change({ op: "add", item: { what: "Delta" } });
  expect(readdirSync(root).filter((f) => f.endsWith(".tmp"))).toEqual([]);
});

test("outside a git repository the lock lives in the temp dir, never under .haystack (the config file)", async () => {
  const { lockPath } = await import("./lock.ts");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "hs-nogit-"));
  writeFileSync(join(dir, ".haystack"), "[register]\n");
  const p = lockPath(dir, "register");
  expect(p.startsWith(join(dir, ".haystack"))).toBe(false);
  expect(p.includes("haystack-locks")).toBe(true);
});

test("an --apply plans only under the lock: a writer that lands between a plan's reads cannot split them (NS-430)", async () => {
  const add = (what: string): Change => ({ op: "add", item: { what } });
  // Both writers see the register before either writes, as concurrent processes do; neither has a plan yet.
  const [seenA, seenB] = [await seeRegister(root, config), await seeRegister(root, config)];
  const [a, b] = await Promise.all([commitChange(root, config, add("writer a"), undefined, seenA), commitChange(root, config, add("writer b"), undefined, seenB)]);
  expect(a.ids[0]).not.toBe(b.ids[0]);
  const items = (await readRegister(root, config.register)).items;
  expect(items.filter((i) => i.what.startsWith("writer")).map((i) => i.what).sort()).toEqual(["writer a", "writer b"]);
  expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
});

test("register add lands in the home kept for its kind (NS-573); the dry run names the file; lint refuses a home that is no source", async () => {
  const kinded = "| id | what | kind | status | pri |\n|---|---|---|---|---|\n";
  writeFileSync(join(root, "bugs.md"), `${kinded}| BUG-1 | Old | defect | open | P2 |\n`);
  writeFileSync(join(root, "register.md"), `${kinded}| ITEM-1 | First | requirement | open | P1 |\n`);
  const homed = { register: { sources: ["register.md", "bugs.md"], homes: { defect: "bugs.md" } } };
  const defect = await planChange(root, homed, { op: "add", item: { what: "Crash on save", kind: "defect" } });
  expect(defect.files.map((f) => f.path)).toEqual(["bugs.md"]);
  expect(defect.description).toContain("bugs.md");
  const req = await planChange(root, homed, { op: "add", item: { what: "Export", kind: "requirement" } });
  expect(req.files.map((f) => f.path)).toEqual(["register.md"]);
  const stray = { register: { sources: ["register.md"], homes: { defect: "elsewhere.md" } } };
  const { lint } = await import("./lint.ts");
  expect((await lint(root, stray)).errors.map((e) => e.rule)).toContain("home-not-source");
  expect((await lint(root, homed)).errors.map((e) => e.rule)).not.toContain("home-not-source");
});
