// NS-428: the history window neither invents nor hides work. Rows at a capped window's edge are pre-existing, a material
// edit counts as a change, and a closing-reason edit is an event: one event model for stats and per-item history.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { registerVersions, transitions } from "./history.ts";
import { registerHistory } from "./register-history.ts";
import { stats } from "./stats.ts";

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

type Row = [id: string, state: string, extra?: { what?: string; pri?: string }];
const table = (rows: Row[], prose = "") =>
  `# Register\n\n${prose}\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n${rows.map(([id, state, x]) => `| ${id} | ${x?.what ?? `${id} work`} | defect | ${state} | ${x?.pri ?? "P2"} |`).join("\n")}\n`;

function repo() {
  const root = mkdtempSync(join(tmpdir(), "hs-window-"));
  roots.push(root);
  const git = (args: string[], stdin?: string) => {
    const r = Bun.spawnSync(["git", ...args], { cwd: root, stdin: stdin === undefined ? "ignore" : Buffer.from(stdin), stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
  };
  git(["init", "-q", "-b", "main"]);
  let begun = false;
  type Made = [rows: Row[], msg: string, at: string, prose?: string];
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  // However many commits, one process writes them and one puts the last in the working tree (NS-1055).
  const commits = (made: Made[]) => {
    git(["fast-import", "--quiet"], made.map(([rows, msg, at, prose], k) =>
      `commit refs/heads/main\ncommitter t <t@example.invalid> ${Date.parse(at) / 1000} +0000\n${data(msg)}${!k && begun ? "from refs/heads/main^0\n" : ""}M 100644 inline register.md\n${data(table(rows, prose))}\n`).join(""));
    git(["reset", "-q", "--hard", "main"]);
    begun = true;
  };
  return { root, commits, commit: (...made: Made) => commits([made]) };
}
const config = { sources: ["register.md"] };
const ctx = (root: string): RunContext => ({ root, runner: "test", revision: "r", fresh: true, config: { register: config } as unknown as HaystackConfig });
const NOW = new Date("2026-12-10T12:00:00Z");

test("after more prose-only commits than the window holds, its first snapshot is pre-existing, not new work (NS-428)", async () => {
  const { root, commits } = repo();
  const rows: Row[] = [["A-1", "open"], ["A-2", "closed"]];
  commits([[rows, "start", "2026-01-01T10:00:00Z"], ...Array.from({ length: 200 }, (_, k): [Row[], string, string, string] => [rows, `prose ${k}`, "2026-12-09T10:00:00Z", `note ${k}`])]);
  const versions = await registerVersions(root, config);
  expect(versions).toHaveLength(200);
  expect(versions[0]!.boundary).toBe(true);
  const t = transitions(versions);
  expect(t.events).toEqual([]);
  expect(t.items.get("A-1")).toMatchObject({ preexisting: true });
  expect(t.items.get("A-2")!.closedAt).toBeUndefined();

  const s = await stats(ctx(root), { now: NOW });
  expect(s.flow.opened).toEqual([]);
  expect(s.flow.closed).toEqual([]);
  // A-1 has been open at least since the window began (about a day), and that is a bound, not its age.
  expect(s.flow.median_open_age_days).toBe(1);
  expect(s.flow.median_open_age_at_least).toBe(true);
  expect(s.flow.oldest_open[0]).toMatchObject({ id: "A-1", at_least: true });
}, 60_000);

test("a window that holds the register's whole history sees creation (NS-428)", async () => {
  const { root, commit } = repo();
  commit([["A-1", "open"], ["A-2", "closed"]], "start", "2026-12-09T10:00:00Z");
  const versions = await registerVersions(root, config);
  expect(versions[0]!.boundary).toBeFalsy();
  const t = transitions(versions);
  expect(t.events.map((e) => `${e.id}:${e.change}`)).toEqual(["A-1:created", "A-2:created"]);
  const s = await stats(ctx(root), { now: NOW });
  expect(s.flow.opened.map((e) => e.id)).toEqual(["A-1", "A-2"]);
  expect(s.flow.median_open_age_at_least).toBe(false);
});

test("a material edit is a change: an item edited today is not unchanged for weeks (NS-428)", async () => {
  const { root, commit } = repo();
  commit([["A-1", "open"], ["A-2", "open"]], "start", "2026-10-01T10:00:00Z");
  commit([["A-1", "open", { what: "A-1 work, now described" }], ["A-2", "open"]], "reword A-1", "2026-12-09T10:00:00Z");
  commit([["A-1", "open", { what: "A-1 work, now described" }], ["A-2", "open", { pri: "P0" }]], "raise A-2", "2026-12-10T08:00:00Z");
  const t = transitions(await registerVersions(root, config));
  expect(t.items.get("A-1")!.lastChanged).toBe("2026-12-09T10:00:00.000Z".replace(".000Z", "Z"));
  expect(t.events.filter((e) => e.change === "edited").map((e) => `${e.id}:${e.fields}`)).toEqual(["A-1:what", "A-2:pri"]);
  const s = await stats(ctx(root), { now: NOW });
  expect(s.flow.stale_open).toEqual([]);
  // an edit is not throughput
  expect(s.flow.opened).toEqual([]);
  expect(s.flow.closed).toEqual([]);
});

test("a closing-reason edit is an event, in stats' model and in per-item history (NS-428)", async () => {
  const { root, commit } = repo();
  const closed = (reason: string): Row[] => [["A-1", "open"], ["A-2", reason], ["A-3", "open"]];
  commit(closed("open"), "start", "2026-12-06T10:00:00Z");
  commit(closed("closed: duplicate of A-1"), "close A-2", "2026-12-07T10:00:00Z");
  commit(closed("closed: duplicate of A-3"), "A-2 duplicates A-3 instead", "2026-12-08T10:00:00Z");
  commit(closed("closed: wontfix"), "A-2 is wontfix", "2026-12-09T10:00:00Z");
  const t = transitions(await registerVersions(root, config));
  expect(t.events.filter((e) => e.id === "A-2").map((e) => e.change)).toEqual(["created", "state", "disposition", "disposition"]);
  const h = await registerHistory(root, config, "A-2");
  expect(h!.events.map((e) => e.event)).toEqual(["added", "changed", "changed", "changed"]);
  expect(h!.events[2]!.changes.map((c) => c.field)).toEqual(["reason"]);
  expect(h!.events[3]!.changes.map((c) => c.field).sort()).toEqual(["disposition", "reason"]);
  // a reason edit does not reopen, close or open anything
  const s = await stats(ctx(root), { now: NOW });
  expect(s.flow.closed.map((e) => e.id)).toEqual(["A-2"]);
  expect(s.flow.reopened).toEqual([]);
});
