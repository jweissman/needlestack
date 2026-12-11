// NS-489: hs repo is the code: a portrait, repo: tasks by name, and push for trunk. Temp repositories, no network.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "hs-repo-")));
const git = (cwd: string, ...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, stdout: "pipe", stderr: "pipe" });
  return r.stdout.toString().trim();
};
const hs = (root: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, env: { ...process.env, NO_COLOR: "1", HAYSTACK_RUNNER: "local:test" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

function repo(): string {
  const root = tmp();
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[support.test]\ndescription = "write a file"\ncommand = ["sh", "-c", "echo ran > ran.txt; exit 3"]\n`);
  writeFileSync(join(root, "a.ts"), "export const a = 1;\n");
  writeFileSync(join(root, "a.test.ts"), "export {};\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "base");
  return root;
}

test("hs repo is a short portrait; --json carries a schema", () => {
  const root = repo();
  const r = hs(root, "repo");
  expect(r.code).toBe(0);
  const lines = r.out.trimEnd().split("\n");
  expect(lines.length).toBeLessThanOrEqual(10);
  for (const w of ["code ", "largest", "hotspots", "trunk", "more       hs repo tasks"]) expect(r.out).toContain(w);
  expect(r.out).toContain("1 source files");
  const j = JSON.parse(hs(root, "repo", "--json").out);
  expect(j.schema).toBe(1);
  expect(j.tests.files).toBe(1);
});

test("hs repo tasks lists support tasks; hs repo NAME runs one and exits with its code; unknown exits 2", () => {
  const root = repo();
  expect(hs(root, "repo", "tasks").out).toContain("test\twrite a file");
  const r = hs(root, "repo", "test");
  expect(existsSync(join(root, "ran.txt"))).toBe(true);
  expect(r.code).toBe(1);
  const bad = hs(root, "repo", "frob");
  expect(bad.code).toBe(2);
  expect(bad.err).toContain("test");
});

test("hs repo push: a dry run names the commits ahead and pushes nothing; --apply pushes; dirty is refused", () => {
  const root = repo();
  const bare = tmp();
  git(bare, "init", "-q", "--bare", "-b", "main");
  git(root, "remote", "add", "origin", bare);
  git(root, "push", "-q", "-u", "origin", "main");
  writeFileSync(join(root, "b.ts"), "export const b = 2;\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "second");
  expect(hs(root, "repo").out).toContain("main 1 ahead, 0 behind origin/main");
  const before = git(bare, "rev-parse", "main");
  const dry = hs(root, "repo", "push");
  expect(dry.code).toBe(0);
  expect(dry.out).toContain("1 commit ahead");
  expect(git(bare, "rev-parse", "main")).toBe(before);
  writeFileSync(join(root, "a.ts"), "export const a = 9;\n");
  const dirty = hs(root, "repo", "push", "--apply");
  expect(dirty.code).toBe(1);
  expect(dirty.err).toContain("dirty");
  expect(git(bare, "rev-parse", "main")).toBe(before);
  git(root, "checkout", "-q", "--", "a.ts");
  expect(hs(root, "repo", "push", "--apply").code).toBe(0);
  expect(git(bare, "rev-parse", "main")).toBe(git(root, "rev-parse", "HEAD"));
});
