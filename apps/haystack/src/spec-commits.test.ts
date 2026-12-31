// NS-1054: the commits behind a failed spec are asked of git once for each revision.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askedAs, lastCommits } from "./spec-commits.ts";

const dirs: string[] = [];
let root: string;
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const commit = (subject: string) => (writeFileSync(join(root, "a.test.ts"), subject), git("add", "-A"), git("commit", "-qm", subject), git("rev-parse", "HEAD"));
const table = () => join(root, ".git/haystack/spec-commits.json");
const subjects = async (revision?: string, spec = "a.test.ts") => {
  const asked = { spec, ...(revision ? { revision } : {}) };
  return (await lastCommits(root, [asked, asked])).get(askedAs(asked))!.map((c) => c.subject);
};

beforeEach(() => {
  dirs.push((root = realpathSync(mkdtempSync(join(tmpdir(), "hs-spec-commits-")))));
  git("init", "-q", "-b", "main");
});
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("an answer is kept for its revision, a dirty tree's too, and a later commit has its own", async () => {
  const one = commit("one");
  expect(await subjects(`${one}+dirty`)).toEqual(["one"]);
  const was = JSON.parse(readFileSync(table(), "utf8"));
  was.at[`${one} a.test.ts`][0].subject = "from the table";
  writeFileSync(table(), JSON.stringify(was));
  expect(await subjects(one)).toEqual(["from the table"]);
  const four = (commit("two"), commit("three"), commit("four"));
  expect(await subjects(four)).toEqual(["four", "three", "two"]);
  expect(await subjects(four, "no\tsuch.test.ts")).toEqual([]);
  writeFileSync(table(), "{");
  expect(await subjects(one)).toEqual(["one"]);
});

test("HEAD, a branch and a commit that is not here are answered as of now; a shallow clone's answers are not kept", async () => {
  const one = commit("one");
  for (const revision of [undefined, "main", "0123456789"]) expect(await subjects(revision)).toEqual(["one"]);
  expect(Object.keys(JSON.parse(readFileSync(table(), "utf8")).at)).toEqual([`${one} a.test.ts`]);
  commit("two");
  for (const revision of [undefined, "main", "0123456789"]) expect(await subjects(revision)).toEqual(["two", "one"]);
  const from = root;
  root = join(from, "shallow");
  Bun.spawnSync(["git", "clone", "-q", "--depth", "1", `file://${from}`, root], { stderr: "ignore" });
  expect(await subjects(git("rev-parse", "HEAD"))).toEqual(["two"]);
  expect(existsSync(table())).toBe(false);
});
