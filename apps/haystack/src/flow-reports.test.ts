// NS-745 and NS-67: how old the open work is, and how fast it moves, from commits to what hs stats register prints.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flowOf, renderFlow } from "./views/flow.ts";

const HS = new URL("./cli.ts", import.meta.url).pathname;
let root: string;
const DAY = 86_400_000;
/** Noon, so many days ago: far from any midnight, wherever this runs. */
const ago = (days: number) => new Date(Math.floor(Date.now() / DAY) * DAY - days * DAY + 1000);
const day = (days: number) => ago(days).toISOString().slice(0, 10);
const register = (...rows: string[]) => writeFileSync(join(root, "r.md"), `| id | what | kind | state |\n|---|---|---|---|\n${rows.map((r) => `${r} |\n`).join("")}`);
function commit(days: number, subject: string) {
  const at = ago(days).toISOString();
  for (const args of [["add", "-A"], ["commit", "-q", "--allow-empty", "-m", subject]]) {
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdin: "ignore", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
    if (r.exitCode) throw new Error(r.stderr.toString());
  }
}
const hs = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, HS, "--root", root, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  // How far a slow reading is, which a busy machine makes it say, is no fault.
  expect(r.stderr.toString().replace(/^hs: reading the register's history in git .*\n/gm, "")).toBe("");
  return r.stdout.toString();
};
const report = (name: string, ...p: string[]) => (JSON.parse(hs("facts", "report", name, ...p, "--json")) as { rows: Record<string, unknown>[] }).rows;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-flow-")));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root, stdin: "ignore" });
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
  commit(30, "B-7: a look ahead");
  register("| A-1 | one | defect | open", "| A-2 | two | defect | open");
  commit(17, "the register");
  register("| A-1 | one | defect | closed", "| A-2 | two | defect | open");
  commit(10, "A-1: done");
  // Another word in a closed row is no closing.
  register("| A-1 | one, said better | defect | closed", "| A-2 | two | defect | open", "| A-3 | three | feature | open");
  commit(3, "A-3: filed");
  // Not committed yet: the history has never seen these three appear.
  register("| A-1 | one, said better | defect | closed", "| A-2 | two | defect | open", "| A-3 | three | feature | open", "| B-7 | seven | feature | open", "| B-4 | four | feature | open", "| C-1 | new | feature | open");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("an open item has the day it was filed, or the latest day it can have been: there when the history begins, or named by a commit; a number is only a guess (NS-745, NS-751)", () => {
  expect(report("item-ages").map((r) => [r.id, r.opened, r.how, r.days, r.around])).toEqual([
    ["B-7", day(30), "named", 30, null],
    ["A-2", day(17), "present", 17, null],
    ["A-3", day(3), "filed", 3, null],
    ["B-4", null, "unknown", null, day(30)],
    ["C-1", null, "unknown", null, null],
  ]);
});

test("weeks count real openings and closings, are at least so many where the history begins in them, and unknown before it (NS-67)", () => {
  const [a, b, c, d] = report("weekly-flow", "weeks=5") as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];
  expect(a).toMatchObject({ week: day(6), known: "whole", opened: 1, closed: 0, in_commits: 1 });
  expect(b).toMatchObject({ week: day(13), known: "whole", opened: 0, closed: 1, median_days_to_close: null, in_commits: 1 });
  expect(c).toMatchObject({ week: day(20), known: "part", opened: 0, closed: 0 });
  expect(d).toMatchObject({ known: "none", opened: null, closed: null, unclosed_at_end: null });
  // Counted back from now: five are open; A-3 came this week, A-1 closed the week before.
  expect([a.unclosed_at_end, b.unclosed_at_end, c.unclosed_at_end]).toEqual([5, 4, 5]);
});

test("hs stats register shows both, and says which ages are bounds; --json carries the same", () => {
  const text = hs("stats", "register");
  expect(text).toContain(`  age        half of those known are at least 17d old (1 dated · 2 there when the history begins or first named in a commit, so at least so old · 2 unknown, 1 of them around ${day(30)} or later by their numbers (a guess))\n`);
  expect(text).toContain("  oldest     B-7 (≥30d) · A-2 (≥17d) · A-3 (3d)\n");
  expect(text).toMatch(new RegExp(`  ${day(20)} +≥0 +≥0 +5 +0 `));
  expect(text).toContain("0.5 opened and 0.5 closed a week over 2 whole weeks: work not closed holds level\n");
  expect(JSON.parse(hs("stats", "--json"))).toMatchObject({ schema: 2, pace: { ages: { open: 5, filed: 1, at_least: 2, unknown: 2, guessed: 1, median_days: 17 } } });
  // Kept and asked again: the same words.
  expect(hs("stats", "register")).toBe(text);
});

test("the view is given its rows: a day the register writes beside a state counts where it is the earlier, and no history is no flow", async () => {
  const rows: Record<string, Record<string, unknown>[]> = { "item-ages": [{ id: "X-1", opened: "2026-01-20", how: "named", days: 11 }, { id: "X-2", opened: null, how: "unknown", days: null }], "weekly-flow": [{ week: "2026-01-24", known: "none", opened: null, closed: null, unclosed_at_end: null, held_at_end: null, median_days_to_close: null, in_commits: 2 }] };
  const told = (name: string) => ({ asked: true, rows: rows[name]!, coverage: [{ scope: "checkout", of: "worktree", missing: false, says: "current state: here" }, { scope: "history", of: "register", missing: true, says: "a gap" }] });
  const f = (await flowOf((async () => ({ ages: told("item-ages"), weeks: told("weekly-flow") })) as never, new Map([["X-1", "2026-01-01"], ["X-2", "2026-01-30"]]), new Date("2026-01-31T12:00:00Z")))!;
  expect(f.ages).toMatchObject({ filed: 2, at_least: 0, unknown: 0, oldest: [{ id: "X-1", days: 30, at_least: false }, { id: "X-2", days: 1, at_least: false }] });
  const text = renderFlow(f).join("\n");
  expect(text).toMatch(/2026-01-24 +\? +\? +\? +\? +– +2\n/);
  expect(text).toContain("hs facts refresh register");
  expect(text).toEndWith("a gap");
  expect(text).not.toContain("pace");
  expect(await flowOf(async () => undefined, new Map())).toBeUndefined();
});

/** Another repository, from its register at so many days ago; and a shallow clone of it. */
const elsewhere = (steps: [number, string, ...string[]][]) => {
  const home = root;
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-flow-")));
  const mine = root;
  const inside = <T>(at: string, f: () => T): T => { const was = root; root = at; try { return f(); } finally { root = was; } };
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root, stdin: "ignore" });
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
  for (const [days, subject, ...rows] of steps) (register(...rows), commit(days, subject));
  const shallow = join(mine, "shallow");
  Bun.spawnSync(["git", "clone", "-q", "--depth", "1", `file://${mine}`, shallow], { stdin: "ignore" });
  root = home;
  return { whole: <T>(f: () => T) => inside(mine, f), shallow: <T>(f: () => T) => inside(shallow, f), done: () => rmSync(mine, { recursive: true, force: true }) };
};
const row = (id: string, state: string) => `| ${id} | it | defect | ${state}`;

test("opened less closed is what not closed changed by, with work held, reopened and closed from held (NS-751)", () => {
  const e = elsewhere([
    [30, "begin", row("A-1", "open"), row("A-2", "open"), row("A-3", "open")],
    [12, "hold", row("A-1", "open"), row("A-2", "held"), row("A-3", "closed"), row("A-4", "open")],
    [3, "on", row("A-1", "closed"), row("A-2", "closed"), row("A-3", "open"), row("A-4", "closed")],
  ]);
  const [a, b, c] = e.whole(() => report("weekly-flow", "weeks=3")) as Record<string, number>[];
  expect(a).toMatchObject({ opened: 1, reopened: 1, closed: 3, unclosed_at_end: 1, held_at_end: 0, median_days_to_close: 9 });
  expect(b).toMatchObject({ opened: 1, reopened: 0, closed: 1, unclosed_at_end: 3, held_at_end: 1 });
  expect(c!.unclosed_at_end).toBe(3);
  for (const [w, before] of [[a, b], [b, c]] as const) expect(before!.unclosed_at_end! + w!.opened! - w!.closed!).toBe(w!.unclosed_at_end!);
  e.done();
});

test("a shallow clone takes its edge for a bound: nothing was filed, opened or closed there (NS-751)", () => {
  const e = elsewhere([[60, "begin", row("A-1", "open"), row("A-2", "closed")], [1, "again", row("A-1", "open"), row("A-2", "closed"), row("A-3", "open")]]);
  e.shallow(() => {
    expect(report("item-ages").map((r) => r.how)).toEqual(["present", "present"]);
    expect(report("weekly-flow", "weeks=1")[0]).toMatchObject({ known: "part", opened: 0, closed: 0, unclosed_at_end: 2 });
    expect(hs("register", "history", "A-1")).toContain("this clone is shallow, so what it added first may be older");
  });
  expect(e.whole(() => hs("register", "history", "A-1"))).not.toContain("shallow");
  e.done();
});
