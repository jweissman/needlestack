import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { briefing } from "./briefing.ts";
import { changesBetween, materialsOf, type Materials } from "./changes.ts";
import type { Item } from "./register.ts";

// NS-381: only what changed, once per reader.

const red = { state: "red", says: "trunk is red: exit 1" };
const green = { state: "green", says: "trunk is green", quiet: true as const };

test("a transition is told once, a quiet state only when it ends a loud one, and an ending by name", () => {
  const step = (told: Materials, now: Materials) => {
    const r = changesBetween(told, now);
    return { said: r.changes.map((c) => c.says), told: r.told };
  };
  let s = step({}, { trunk: green, "item:X-1": { state: "P0", says: "P0 X-1: data loss" } });
  expect(s.said).toEqual(["P0 X-1: data loss"]); // green was never news
  s = step(s.told, { trunk: red, "item:X-1": { state: "P0", says: "P0 X-1: the build eats data" } });
  expect(s.said).toEqual(["trunk is red: exit 1"]); // new words are not a new state
  s = step(s.told, {}); // trunk could not be told: that ends nothing
  expect(s.said).toEqual(["over: P0 X-1: the build eats data"]);
  s = step(s.told, { trunk: red });
  expect(s.said).toEqual([]);
  s = step(s.told, { trunk: green });
  expect(s.said).toEqual(["trunk is green"]);
});

test("a slice is never narrowed in silence: an open item that leaves it is told, a closed one or an unread plan is not (NS-376)", () => {
  const b = briefing({ stopTheLine: [], trunk: { state: "unknown", why: "" }, lanes: [], queue: { items: [], faults: [] }, trunkName: "main", gates: [], head: "abc", now: new Date() });
  const items = (closed: string[]) => ["X-1", "X-2", "X-3"].map((id) => ({ id, what: id, kind: "defect", state: closed.includes(id) ? "closed" : "open", pri: "P2", needs: [] }) as unknown as Item);
  const at = (members: string[] | undefined, closed: string[] = []) => materialsOf({ items: items(closed), approvals: [], briefing: b, queue: [], ...(members ? { slice: { name: "first", members } } : {}) });
  const first = changesBetween({}, at(["X-1", "X-2", "X-3"]));
  expect(first.changes).toEqual([]);
  const unread = changesBetween(first.told, at(undefined));
  expect(unread.changes).toEqual([]);
  const closed = changesBetween(unread.told, at(["X-1", "X-2", "X-3"], ["X-3"]));
  expect(closed.changes).toEqual([]);
  expect(changesBetween(closed.told, at(["X-1"], ["X-3"])).changes.map((c) => c.says)).toEqual(["the slice first no longer holds X-2, which is still open"]);
  expect(changesBetween(closed.told, at([], ["X-3"])).changes).toHaveLength(2); // the plan names no slice at all now
});

test("hs stats attention --changes NAME: each name hears of a thing once, and nothing is printed when nothing changed", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-changes-"));
  try {
    const sh = (...argv: string[]) => {
      const r = Bun.spawnSync(argv, { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "off", HAYSTACK_OFFLINE: "1" } });
      return { out: r.stdout.toString(), err: r.stderr.toString(), code: r.exitCode };
    };
    const changes = (name: string, ...more: string[]) => sh(process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "stats", "attention", "--changes", name, ...more);
    const rows = (...pris: string[]) => writeFileSync(join(root, "r.md"), `| id | what | kind | state | pri |\n|---|---|---|---|---|\n${pris.map((p, k) => `| X-${k + 1} | thing ${k + 1} | defect | open | ${p} |`).join("\n")}\n`);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
    rows("P2");
    sh("git", "init", "-q", "-b", "main");
    sh("git", "add", "-A");
    sh("git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one");
    expect(changes("slack")).toEqual({ out: "", err: "", code: 0 });
    rows("P2", "P1");
    expect(changes("slack").out).toBe("P1 X-2: thing 2  → hs register show X-2\n");
    expect(changes("slack").out).toBe("");
    expect(JSON.parse(changes("morning", "--json").out)).toEqual({ hs: expect.objectContaining({ report: "stats attention --changes morning" }), schema: 1, name: "morning", changes: [{ key: "item:X-2", from: null, to: "P1", says: "P1 X-2: thing 2", next: "hs register show X-2" }] });
    rows("P2");
    expect(changes("slack").out).toBe("over: P1 X-2: thing 2\n");
    expect(changes("../x").code).not.toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
