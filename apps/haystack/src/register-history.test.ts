// hs register history and similar (NS-414, NS-417), on a fixture repository with a few commits and no network.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;

const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
};
const table = (rows: string[]) => ["# Register", "", "| id | what | kind | state | pri |", "| --- | --- | --- | --- | --- |", ...rows, ""].join("\n");
const commit = (message: string) => {
  git("add", "-A");
  git("commit", "-q", "-m", message);
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-reghist-"));
  git("init", "-q", "-b", "main");
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["docs/register.md"]\n');
  const other = "| T-41 | export the audit report as csv | feature | open | P2 |";
  writeFileSync(join(root, "docs/register.md"), table(["| T-4 | landing queue run lease per trunk | feature | open | P1 |", other]));
  commit("add T-4");
  writeFileSync(join(root, "docs/register.md"), table(["| T-4 | landing queue run lease per trunk | feature | active | P0 |", other]));
  commit("start work");
  writeFileSync(join(root, "docs/notes.md"), "see T-4 for the lease\n");
  commit("T-4: take the lease; T-41 is another thing");
  writeFileSync(join(root, "docs/register.md"), table(["| T-4 | landing queue run lease per trunk | feature | closed | P0 |", other]));
  commit("Land T-4");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const hs = (...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_EMBED_ENDPOINT: "" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

test("history shows the add, each state change and the commits and files that cite the item (NS-414)", () => {
  const r = hs("register", "history", "T-4");
  expect(r.code).toBe(0);
  const lines = r.out.split("\n");
  expect(lines.findIndex((l) => l.includes("added") && l.includes("add T-4"))).toBeLessThan(lines.findIndex((l) => l.includes("state open → active")));
  expect(r.out).toContain("pri P1 → P0");
  expect(r.out).toContain("state active → closed");
  expect(r.out).toContain("T-4: take the lease");
  expect(r.out).toContain("docs/notes.md:1");
  // a word-boundary match: T-4 is not T-41
  const h = JSON.parse(hs("register", "history", "T-4", "--json").out);
  expect(h.commits.map((c: { subject: string }) => c.subject)).toEqual(["add T-4", "T-4: take the lease; T-41 is another thing", "Land T-4"]);
  expect(h.events.map((e: { event: string }) => e.event)).toEqual(["added", "changed", "changed"]);
});

test("history of an unknown id exits 1 (NS-414)", () => {
  const r = hs("register", "history", "T-999");
  expect(r.code).toBe(1);
  expect(r.err).toContain("T-999");
});

test("similar ranks the item that shares the most words first, and add warns on a look-alike (NS-417)", () => {
  const r = hs("register", "similar", "landing queue run with a lease");
  expect(r.code).toBe(0);
  expect(r.out.split("\n")[0]).toContain("T-4");
  const j = JSON.parse(hs("register", "similar", "landing queue run with a lease", "--json").out).rows;
  expect(j[0].id).toBe("T-4");
  expect(j[0].score).toBeGreaterThan(0.4);
  // T-4 is closed in the fixture's last commit: no warning for it; T-41 is open and unrelated
  expect(hs("register", "add", "--what", "landing queue run lease per trunk again").err).not.toContain("reads like open item");
  const warn = hs("register", "add", "--what", "export the audit report as csv files", "--apply");
  expect(warn.code).toBe(0);
  expect(warn.err).toContain("reads like open item T-41");
  expect(warn.out).toContain("add");
});

test("NS-528: a reason given when an item closes reads 'closed: fixed in save.ts', not 'reason  → closed : fixed in save.ts'", () => {
  const was = root;
  root = mkdtempSync(join(tmpdir(), "hs-reghist-reason-"));
  try {
    git("init", "-q", "-b", "main");
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, ".haystack"), '[register]\nsources = ["docs/register.md"]\n');
    writeFileSync(join(root, "docs/register.md"), table(["| T-2 | a thing | defect | open | P2 |"]));
    commit("add T-2");
    writeFileSync(join(root, "docs/register.md"), table(["| T-2 | a thing | defect | closed (2026-12-14): fixed in save.ts | P2 |"]));
    commit("close T-2");
    const line = hs("register", "history", "T-2").out.split("\n").find((l) => l.includes("changed"))!;
    expect(line).toContain("state open → closed; closed: fixed in save.ts");
    expect(line).not.toContain("reason");
    expect(line).not.toContain("closed :");
  } finally {
    rmSync(root, { recursive: true, force: true });
    root = was;
  }
});
