import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compacted, compactText } from "./compact.ts";

test("a long list keeps its first five, one inside a list two, and what is left out is counted by its place (NS-1104)", () => {
  const { value, left } = compacted({ items: Array.from({ length: 8 }, (_, i) => ({ id: i, on: [1, 2, 3] })), few: [1, 2], none: [], unread: null });
  expect(value).toEqual({ items: [0, 1, 2, 3, 4].map((id) => ({ id, on: [1, 2] })), few: [1, 2], none: [], unread: null });
  expect(left).toEqual({ items: 3, "items.on": 5 });
});

test("a list that runs from old to new keeps its newest", () => {
  const items = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ at: `2026-12-0${n}`, n }));
  const kept = (rows: object[]) => (compacted({ rows }).value as { rows: { n: number }[] }).rows.map((r) => r.n);
  expect(kept(items)).toEqual([3, 4, 5, 6, 7]);
  expect(kept([...items].reverse())).toEqual([7, 6, 5, 4, 3]);
});

test("text is cut in a list and nowhere else, and the envelope never is", () => {
  const long = "x".repeat(300);
  const gaps = ["a", "b", "c", "d", "e", "f"];
  const said = JSON.parse(compactText(JSON.stringify({ hs: { report: "show A-1", gaps }, what: long, rows: [long] })));
  expect(said.what).toBe(long);
  expect(said.rows[0]).toHaveLength(160);
  expect(said.hs).toEqual({ report: "show A-1", gaps }); // nothing was left out, so nothing says so
  expect(compactText("not JSON")).toBe("not JSON");
});

test("hs REPORT --compact is its --json with the lists cut: one line, and the report it names is the one to type", () => {
  const hs = (...args: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", "examples/orchard", ...args], { stdin: "ignore" }).stdout.toString();
  for (const report of ["stats", "register"]) {
    const [whole, short] = [JSON.parse(hs(report, "--json")), hs(report, "--compact")];
    expect(short.trimEnd()).not.toContain("\n");
    const read = JSON.parse(short);
    expect(read.hs.report).toBe(whole.hs.report);
    expect(Object.keys(read)).toEqual(Object.keys(whole));
  }
});

test("hs verify --json --compact is one document: the receipt, cut, and none of the run's events (NS-1134)", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-compact-"));
  try {
    writeFileSync(join(root, "r.md"), "| id | what | state | pri |\n|---|---|---|---|\n| A-1 | one | open | P2 |\n");
    writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
    for (const a of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "one"]]) Bun.spawnSync(["git", ...a], { cwd: root });
    const hs = (...a: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), ...a], { cwd: root, stdin: "ignore" }).stdout.toString().trim();
    expect(hs("verify", "--json").split("\n").length).toBeGreaterThan(1);
    const said = hs("verify", "--json", "--compact");
    expect(said).not.toContain("\n");
    expect(JSON.parse(said)).toMatchObject({ type: "receipt", status: "passed", capability: { name: "verify" } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
