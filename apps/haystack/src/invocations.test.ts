// NS-401: each command leaves its shape in this clone, never what was typed, and the warehouse counts them.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EARLIER, INVOCATIONS, noteInvocation, noteStart, RUNNING } from "./invocations.ts";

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
  hs(["readiness", "debt"]);
  hs(["context", "debt"]);
  hs(["stats"], { HAYSTACK_TELEMETRY: "off" });
  hs(["stats", "--pure"]);
  expect(lines().map(({ at, ms, ...l }) => l)).toEqual([
    { command: "register", flags: "grep state", answered: "typescript", code: 0 },
    { command: "register show", flags: "", answered: "typescript", code: 1 },
    { command: "register similar", flags: "json", answered: "typescript", code: 0 },
    { command: "readiness debt", flags: "", answered: "typescript", code: 0 }, // a word of its report is hs's own
    { command: "context", flags: "", answered: "typescript", code: 0 }, // the same word there is what somebody typed
  ]);
  expect(lines()[0].ms).toBeGreaterThan(0);
  expect(readFileSync(log(), "utf8")).not.toMatch(/secret|T-9/);
});

test("what a task runs in its own repository is not noted, and the command that started it is; another repository's task is (NS-838)", () => {
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["r.md"]\n\n[support.look]\ncommand = "'${process.execPath}' '${join(import.meta.dir, "cli.ts")}' register show T-1"\n`);
  const before = lines().length;
  expect(hs(["run", "repo:look"]).out).toContain("a lamp");
  hs(["register", "show", "T-1"], { HAYSTACK_TASK_OF: join(root, "..") });
  expect(lines().slice(before).map((l) => l.command)).toEqual(["run", "register show"]);
  hs(["register"], { HAYSTACK_TASK_OF: join(root, ".git") });
  expect(lines()).toHaveLength(before + 2);
  writeFileSync(log(), `${lines().slice(0, before).map((l) => JSON.stringify(l)).join("\n")}\n`);
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
});

test("hs facts report commands counts them, with who answered", () => {
  const before = readFileSync(log(), "utf8");
  const line = (answered: string, ms: number, at = new Date().toISOString()) => `${JSON.stringify({ at, command: "sprint", flags: "", answered, ms, code: 0 })}\n`;
  // Minutes, not milliseconds: the most time comes first, and on a busy machine a command run above took longer than a second.
  writeFileSync(log(), before + line("native", 4) + line("mcp", 50) + line("typescript", 300_000) + line("typescript", 500_000) + line("typescript", 9_000_000, "2026-01-01T00:00:00.000Z"));
  const { rows } = JSON.parse(hs(["facts", "report", "commands", "--json"]).out);
  expect(rows[0]).toEqual({ command: "sprint", runs: 4, native: 1, mcp: 1, typescript_ms: 400_000, typescript_s: 800 });
  expect(rows.map((r: { command: string }) => r.command)).toContain("register --grep --state");
});

test("a command that is killed is found by the next one, once, with neither a time nor a code (NS-746)", async () => {
  const running = join(root, ".git", "haystack", RUNNING);
  // A command that waits: its provider sleeps.
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n\n[support.wait]\ncommand = "sleep 30"\n');
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "run", "repo:wait"], { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "ignore", env });
  for (let i = 0; i < 200 && !(existsSync(running) && readdirSync(running).includes(String(p.pid))); i++) await Bun.sleep(25);
  // While it runs it is not called unfinished.
  hs(["register"]);
  expect(readdirSync(running)).toEqual([String(p.pid)]);
  p.kill("SIGKILL");
  await p.exited;
  const { rows } = JSON.parse(hs(["facts", "report", "unfinished", "--json"]).out);
  expect(rows).toEqual([{ started_utc: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d$/), command: "run", usually_s: null }]);
  hs(["register"]);
  expect(lines().filter((l) => l.code === null)).toHaveLength(1);
  expect(readdirSync(running)).toEqual([]);
  // One that fails with an error is finished: it has its code.
  hs(["register", "--where", "nonsense ~~~"]);
  expect(lines().at(-1)).toMatchObject({ command: "register", code: 2 });
}, 20_000);

test("noting a start fails no command: with no state here it leaves nothing", () => {
  const bare = mkdtempSync(join(tmpdir(), "hs-bare-"));
  noteStart(bare, { command: "x", flags: "" });
  expect(readdirSync(bare)).toEqual([]);
  rmSync(bare, { recursive: true, force: true });
});

test("the log starts again when it is long, and the one before it is kept", () => {
  noteInvocation(root, { command: "x", flags: "" }, 1, 0, 10);
  expect(lines()).toHaveLength(1);
  expect(statSync(join(root, ".git", "haystack", EARLIER)).size).toBeGreaterThan(10);
  expect(JSON.parse(hs(["facts", "query", "select count(*) n from invocation where command = 'sprint'", "--json"]).out).rows).toEqual([{ n: 5 }]);
});
