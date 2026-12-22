import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
let root: string;
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=a@b", "-c", "user.name=n", ...a], { cwd: root });
const hs = (...a: string[]) => Bun.spawnSync(["bun", BIN, "--root", root, ...a], { cwd: root, env: { ...process.env, NO_COLOR: "1" } });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-reason-"));
  git("init", "-q");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
  writeFileSync(join(root, "r.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | one | defect | open (2026-11-20): acceptance: one test | P1 |\n");
  git("add", "-A");
  git("commit", "-qm", "init");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("NS-515: --reason accompanies a priority change, is kept in the state cell, and hs register history shows it", () => {
  const r = hs("register", "set", "A-1", "--pri", "P2", "--reason", "features, not blockers", "--apply");
  expect(r.exitCode).toBe(0);
  expect(readFileSync(join(root, "r.md"), "utf8")).toContain("| open (" + new Date().toISOString().slice(0, 10) + "): features, not blockers; was: acceptance: one test | P2 |");
  git("commit", "-qam", "A-1 to P2");
  const h = hs("register", "history", "A-1").stdout.toString();
  expect(h).toContain("pri P1 → P2");
  expect(h).toContain("features, not blockers");
});

test("NS-515: --reason alone is still refused, in words that name what to add", () => {
  const r = hs("register", "set", "A-1", "--reason", "why");
  expect(r.exitCode).not.toBe(0);
  expect(r.stderr.toString()).toContain("give --state, --pri, --capability, --owner, --what or --append");
});

test("NS-515: a format that cannot hold a reason says so plainly", () => {
  writeFileSync(join(root, "r.md"), "- [ ] A-1 a checklist line P1\n");
  const r = hs("register", "set", "A-1", "--pri", "P2", "--reason", "why", "--apply");
  expect(r.exitCode).not.toBe(0);
  expect(r.stderr.toString()).toContain("a checklist line");
  expect(r.stderr.toString()).toContain("nowhere to keep a reason");
  expect(readFileSync(join(root, "r.md"), "utf8")).toContain("P1");
});
