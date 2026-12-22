import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execute } from "./execute.ts";
import { headOf, keepHead } from "./head.ts";

let root: string;
const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: root, stderr: "ignore" }).stdout.toString().trim();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-head-"));
  git("init", "-q");
  mkdirSync(join(root, ".git/haystack"), { recursive: true });
  git("commit", "-q", "--allow-empty", "-m", "one");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("HEAD's short id is kept by its full one, and a new commit is asked of git again (NS-694)", () => {
  const file = join(root, ".git/haystack/head.json");
  const short = git("rev-parse", "--short", "HEAD");
  expect(headOf(root)).toBe(short);
  expect(existsSync(file)).toBe(false); // reading keeps nothing
  keepHead(root);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ full: git("rev-parse", "HEAD"), short });
  // The kept one answers: a longer short id written there is given back.
  writeFileSync(file, JSON.stringify({ full: git("rev-parse", "HEAD"), short: git("rev-parse", "HEAD").slice(0, 12) }));
  expect(headOf(root)).toBe(git("rev-parse", "HEAD").slice(0, 12));
  git("commit", "-q", "--allow-empty", "-m", "two");
  expect(headOf(root)).toBe(git("rev-parse", "--short", "HEAD"));
  // One that is not of its commit, or is broken, is not believed.
  writeFileSync(file, JSON.stringify({ full: git("rev-parse", "HEAD"), short: "zzzzzzz" }));
  expect(headOf(root)).toBe(git("rev-parse", "--short", "HEAD"));
  writeFileSync(file, "{");
  expect(headOf(root)).toBe(git("rev-parse", "--short", "HEAD"));
});

test("a run told a longer revision, as a landing's gate is, does not make it HEAD's short id (NS-703)", async () => {
  const long = git("rev-parse", "HEAD").slice(0, 12);
  await execute({ root, runner: "test", revision: long, config: {} }, { id: "r1", capability: "lint", inputs: {} } as never, () => {});
  expect(headOf(root)).toBe(git("rev-parse", "--short", "HEAD"));
});
