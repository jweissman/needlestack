import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { senderOf } from "./neighbours.ts";

const top = realpathSync(mkdtempSync(join(tmpdir(), "hs-neighbours-")));
afterAll(() => rmSync(top, { recursive: true, force: true }));
const env = { ...process.env, HAYSTACK_TELEMETRY: "off", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, env, stdout: "pipe", stderr: "pipe" }).stdout.toString();
const hs = (at: string, ...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", join(top, at), ...args], { cwd: join(top, at), env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { exit: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const REGISTER = '[register]\nsources = ["r.md"]\n';
beforeAll(() => {
  for (const [name, config] of [["here", `${REGISTER}\n[neighbour.lamp]\npath = "../lamp"\n\n[neighbour.kept]\npath = "../kept"\n\n[neighbour.gone]\npath = "../gone"\n\n[neighbour.bare]\npath = "../bare"\n\n[neighbour.self]\npath = "."\n`], ["lamp", REGISTER], ["kept", REGISTER], ["bare", ""]] as const) {
    mkdirSync(join(top, name));
    writeFileSync(join(top, name, "r.md"), "| id | what | state | pri |\n|---|---|---|---|\n| X-1 | a lamp | open | P1 |\n");
    if (config) writeFileSync(join(top, name, ".haystack"), config);
    if (name === "kept") {
      mkdirSync(join(top, name, "docs"));
      writeFileSync(join(top, name, "docs/notes.md"), "# Notes\n");
    }
    git(join(top, name), "init", "-q", "-b", "main");
    git(join(top, name), "add", ".");
    git(join(top, name), "commit", "-q", "-m", "init");
  }
  git(join(top, "here"), "worktree", "add", "-q", join(top, "lanes/one"), "-b", "one");
});

test("a note with an address is left in the other clone's log, signed, and is no change to its files (NS-910)", () => {
  const r = hs("here", "note", "--to", "lamp", "--as", "joe", "your export dropped a column");
  expect([r.exit, r.err]).toEqual([0, ""]);
  expect(readFileSync(join(top, "lamp/.git/haystack/notes.md"), "utf8")).toContain("joe at here: your export dropped a column");
  expect(git(join(top, "lamp"), "status", "--short")).toBe("");
  expect(existsSync(join(top, "here/.git/haystack/notes.md"))).toBe(false);
  expect(hs("lamp", "notes").out).toContain("joe at here");
  const news = JSON.parse(hs("lamp", "news", "--json").out);
  expect(news.messages).toMatchObject({ count: 1, latest: { from: "here", text: "your export dropped a column" } });
  expect(hs("lamp", "news").out).toContain("latest from here: your export dropped a column");
});

test("from a lane the neighbour is found from the main checkout; once triaged, news says it no more", () => {
  expect(hs("lanes/one", "note", "--to", "lamp", "--as", "joe", "and a row").exit).toBe(0);
  expect(JSON.parse(hs("lamp", "news", "--json").out).messages.count).toBe(2);
  expect(hs("lamp", "notes", "triage", "--grep", "and a row", "--to", "none", "--apply").exit).toBe(0);
  expect(JSON.parse(hs("lamp", "news", "--json").out).messages.count).toBe(1);
});

test("a clone that commits its notes is written to there, and that is said", () => {
  const r = hs("here", "note", "--to", "kept", "a word");
  expect(r.out).toContain("a file that clone commits");
  expect(readFileSync(join(top, "kept/docs/notes.md"), "utf8")).toContain("at here: a word");
});

test("an address that leads nowhere is refused by name, and nothing is written", () => {
  for (const [name, why] of [["lmap", "no neighbour lmap (lamp, kept, gone, bare, self)"], ["gone", "is not there"], ["bare", "not a repository with a .haystack"], ["self", "is this repository"], ["toString", "no neighbour toString"]]) {
    const r = hs("here", "note", "--to", name!, "a word");
    expect(r.exit).toBe(2);
    expect(r.err).toContain(why!);
  }
  expect(existsSync(join(top, "here/.git/haystack/notes.md"))).toBe(false);
});

test("an author of one's own is no sender", () => {
  expect(senderOf({ author: "joe" })).toBeUndefined();
  expect(senderOf({ author: "joe at lamp" })).toBe("lamp");
});
