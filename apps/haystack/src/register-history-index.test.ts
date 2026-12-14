// NS-548: the citation index answers as a direct `git grep` of the working tree would, and is rebuilt when HEAD moves.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHistory } from "./register-history.ts";

let root: string;
const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0 && r.exitCode !== 1) throw new Error(r.stderr.toString());
  return r.stdout.toString();
};
const config = { sources: ["register.md"], prefixes: ["T"] };
const direct = (id: string) =>
  git("grep", "-I", "-n", "-w", "-F", "-e", id, "--", ".", ":(exclude)register.md").split("\n").filter(Boolean).map((l) => l.split(":").slice(0, 2).join(":"));
const files = async (id: string) => (await registerHistory(root, config, id))?.files ?? [];

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-cite-"));
  git("init", "-q", "-b", "main");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "register.md"), "| T-4 | x |\n| T-41 | y |\n");
  writeFileSync(join(root, "src/a.ts"), "// T-4 here\nconst x = 1; // T-4 again, T-41\n");
  writeFileSync(join(root, "src/b.ts"), "// T-4 in b\n");
  writeFileSync(join(root, "src/c.ts"), "// T-4 in c\n");
  writeFileSync(join(root, "src/d.ts"), "// nothing\n");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the index agrees with a direct search: committed hits, a modified, an untracked and a deleted file", async () => {
  expect(await files("T-4")).toEqual(direct("T-4"));
  expect(await files("T-4")).toEqual(["src/a.ts:1", "src/a.ts:2", "src/b.ts:1", "src/c.ts:1"]);
  expect(existsSync(join(root, ".git/haystack/citations.json"))).toBe(true);
  writeFileSync(join(root, "src/a.ts"), "// moved\n\n// T-4 now line 3\n"); // modified
  writeFileSync(join(root, "src/d.ts"), "T-4\n"); // modified, gained a hit
  writeFileSync(join(root, "src/new.ts"), "// T-4 untracked\n"); // untracked: git grep does not search it, nor does the index
  unlinkSync(join(root, "src/b.ts")); // deleted
  const got = await files("T-4");
  expect(got).toEqual(direct("T-4"));
  expect(got).toEqual(["src/a.ts:3", "src/c.ts:1", "src/d.ts:1"]);
  expect(await files("T-41")).toEqual(direct("T-41"));
  expect(await files("T-999")).toEqual([]);
});

test("a new HEAD rebuilds the index", async () => {
  git("add", "-A");
  git("commit", "-q", "-m", "second");
  const before = JSON.parse(readFileSync(join(root, ".git/haystack/citations.json"), "utf8")).tree;
  expect(await files("T-4")).toEqual(direct("T-4"));
  const after = JSON.parse(readFileSync(join(root, ".git/haystack/citations.json"), "utf8"));
  expect(after.tree).not.toBe(before);
  expect(after.tree).toBe(git("rev-parse", "HEAD^{tree}").trim());
  expect(after.ids["T-4"]).toEqual(["register.md:1", "src/a.ts:3", "src/c.ts:1", "src/d.ts:1", "src/new.ts:1"]);
});
