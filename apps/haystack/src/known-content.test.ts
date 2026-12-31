// NS-1058: a fresh worktree digests its inputs by what git names, and gets the very key that reading them gives.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { knownContent } from "./known-content.ts";
import { inputsKey } from "./measure.ts";

let top: string;
let main: string;
const git = (root: string, ...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
};
const table = () => join(main, ".git/haystack/content-by-blob.json");
const worktree = (name: string) => (git(main, "worktree", "add", "-q", "--detach", join(top, name)), join(top, name));
const key = (root: string) => inputsKey(root, "c", ["data/**"]);
/** The key of the same files in a place without git, where each is read. */
const read = (root: string) => {
  const bare = mkdtempSync(join(top, "read-"));
  Bun.spawnSync(["cp", "-R", join(root, "data"), bare]);
  return key(bare);
};

beforeAll(async () => {
  top = realpathSync(mkdtempSync(join(tmpdir(), "hs-known-")));
  main = join(top, "main");
  mkdirSync(join(main, "data"), { recursive: true });
  for (let i = 0; i < 130; i++) writeFileSync(join(main, "data", `f${i}.txt`), `file ${i}\n`);
  git(main, "init", "-q", "-b", "main");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "one");
  await key(main);
});
afterAll(() => rmSync(top, { recursive: true, force: true }));

test("a fresh worktree has the key that reading gives, and takes each unchanged file from the table", async () => {
  const known = JSON.parse(readFileSync(table(), "utf8"));
  expect(Object.keys(known.blobs)).toHaveLength(130);
  const there = worktree("same");
  expect(await key(there)).toBe(await read(there));
  const content = knownContent(there)!;
  expect(content.of("data/f1.txt", statSync(join(there, "data/f1.txt")).size)).toMatch(/^[0-9a-f]{32}$/);
  // That it is taken and not read is seen by a table that says otherwise.
  const was = readFileSync(table(), "utf8");
  for (const b of Object.keys(known.blobs)) known.blobs[b][0] = "0".repeat(32);
  writeFileSync(table(), JSON.stringify(known));
  expect(await key(worktree("other"))).not.toBe(await read(there));
  writeFileSync(table(), was);
});

test("what is edited, staged, new, or told to be left alone is read as it is", async () => {
  const there = worktree("edited");
  const stat = statSync(join(there, "data/f1.txt"));
  writeFileSync(join(there, "data/f1.txt"), "FILE 1\n"); // the same size and time as before
  utimesSync(join(there, "data/f1.txt"), stat.atime, stat.mtime);
  writeFileSync(join(there, "data/f2.txt"), "file 9\n");
  git(there, "add", "data/f2.txt");
  writeFileSync(join(there, "data/new.txt"), "new\n");
  git(there, "update-index", "--assume-unchanged", "data/f3.txt");
  writeFileSync(join(there, "data/f3.txt"), "file 0\n");
  expect(await key(there)).toBe(await read(there));
});

test("a file that git stores otherwise than it stands is never in the table, and one that cannot be read leaves every file read", async () => {
  const there = worktree("ends");
  writeFileSync(join(there, ".gitattributes"), "*.txt text eol=crlf\n");
  for (let i = 0; i < 130; i++) writeFileSync(join(there, "data", `f${i}.txt`), `other ${i}\r\n`);
  git(there, "add", "-A");
  git(there, "commit", "-qm", "ends");
  const had = readFileSync(table(), "utf8");
  expect(await key(there)).toBe(await read(there));
  expect(readFileSync(table(), "utf8")).toBe(had);
  writeFileSync(table(), "{");
  const again = worktree("again");
  expect(await key(again)).toBe(await read(again));
  expect(Object.keys(JSON.parse(readFileSync(table(), "utf8")).blobs)).toHaveLength(130);
});

test("a folder without git, or one inside a checkout, is read", () => {
  expect(existsSync(join(main, "data/.git"))).toBe(false);
  expect(knownContent(join(main, "data"))).toBeUndefined();
});
