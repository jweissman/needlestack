// NS-401: each command leaves its shape in this clone, never what was typed, and the warehouse counts them.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EARLIER, INVOCATIONS, noteInvocation } from "./invocations.ts";

let root = "";
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "HAYSTACK_TELEMETRY")) as Record<string, string>;
const hs = (args: string[], more: Record<string, string> = {}) => {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore", env: { ...env, ...more } });
  return { code: p.exitCode, out: p.stdout.toString() };
};
const log = () => join(root, ".git", "haystack", INVOCATIONS);
const lines = () => readFileSync(log(), "utf8").trim().split("\n").map((l) => JSON.parse(l));

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-invocations-"));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  writeFileSync(join(root, "r.md"), "| id | what | kind | state |\n|---|---|---|---|\n| T-1 | a lamp | defect | open |\n");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a command leaves its name, verb and flags, how long it took and its exit code: nothing that was typed", () => {
  hs(["register", "show", "T-1"]);
  expect(existsSync(log())).toBe(false); // hs keeps no state here yet, and a read is not what starts it
  mkdirSync(join(root, ".git", "haystack"));
  hs(["register", "--grep", "secret words", "--state", "open"]);
  hs(["register", "show", "T-9"]);
  hs(["register", "similar", "secret words", "--json"]);
  hs(["stats"], { HAYSTACK_TELEMETRY: "off" });
  hs(["stats", "--pure"]);
  expect(lines().map(({ at, ms, ...l }) => l)).toEqual([
    { command: "register", flags: "grep state", answered: "typescript", code: 0 },
    { command: "register show", flags: "", answered: "typescript", code: 1 },
    { command: "register similar", flags: "json", answered: "typescript", code: 0 },
  ]);
  expect(lines()[0].ms).toBeGreaterThan(0);
  expect(readFileSync(log(), "utf8")).not.toMatch(/secret|T-9/);
});

test("hs facts report commands counts them, with who answered", () => {
  const before = readFileSync(log(), "utf8");
  const line = (answered: string, ms: number, at = new Date().toISOString()) => `${JSON.stringify({ at, command: "sprint", flags: "", answered, ms, code: 0 })}\n`;
  writeFileSync(log(), before + line("native", 4) + line("typescript", 300) + line("typescript", 500) + line("typescript", 9000, "2026-01-01T00:00:00.000Z"));
  const { rows } = JSON.parse(hs(["facts", "report", "commands", "--json"]).out);
  expect(rows[0]).toEqual({ command: "sprint", runs: 3, native: 1, typescript_ms: 400, typescript_s: 0.8 });
  expect(rows.map((r: { command: string }) => r.command)).toContain("register --grep --state");
});

test("the log starts again when it is long, and the one before it is kept", () => {
  noteInvocation(root, { command: "x", flags: "" }, 1, 0, 10);
  expect(lines()).toHaveLength(1);
  expect(statSync(join(root, ".git", "haystack", EARLIER)).size).toBeGreaterThan(10);
  expect(JSON.parse(hs(["facts", "query", "select count(*) n from invocation where command = 'sprint'", "--json"]).out).rows).toEqual([{ n: 4 }]);
});
