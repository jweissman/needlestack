// hs repo at-stake --within SECONDS (NS-825): the specs nearest an edit, cheapest first, while their kept times fit.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { memoScope } from "./gitmemo.ts";
import { leadsOf } from "./leads.ts";
import { readTimings } from "./lint.ts";

const HS = join(import.meta.dir, "cli.ts");
const root = mkdtempSync(join(tmpdir(), "hs-within-"));
const put = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));
const git = (...a: string[]) => expect(Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root }).exitCode).toBe(0);
const hs = (...words: string[]) => {
  const p = Bun.spawnSync([process.execPath, HS, "--root", root, ...words], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "" } });
  return { out: p.stdout.toString().trimEnd(), err: p.stderr.toString(), code: p.exitCode };
};
const CONFIG = '[assess]\ntimings = "times.json"\n\n[assess.lanes]\n"**/*-browser.test.ts" = "ci"\n';
const edited = (...paths: string[]) => {
  git("checkout", "-q", ".");
  git("clean", "-qfd");
  for (const p of paths) put(p, "export const lit = 2; // edited");
};
const chosen = (seconds: number) => hs("repo", "at-stake", "--within", String(seconds), "--ids").out.split("\n");

beforeAll(() => {
  git("init", "-q", "-b", "main");
  put(".haystack", CONFIG);
  put("src/lamp.ts", "export const lit = 1; export type Lamp = number;");
  put("src/hall.ts", 'import { lit } from "./lamp"; export const hall = lit;');
  put("packages/oil/package.json", '{ "name": "@house/oil", "exports": { ".": "./src/index.ts" } }');
  put("packages/oil/src/index.ts", "export const oil = 1;");
  put("data/rooms.json", "[]");
  put("test/slow.test.ts", 'import { lit } from "../src/lamp";');
  put("test/quick.test.ts", 'import { lit } from "../src/lamp";');
  put("test/untimed.test.ts", 'import { lit } from "../src/lamp";');
  put("test/lamp-browser.test.ts", 'import { lit } from "../src/lamp";');
  put("test/types.test.ts", 'import type { Lamp } from "../src/lamp";');
  put("test/hall.test.ts", 'import { hall } from "../src/hall";');
  put("test/oil.test.ts", 'import { oil } from "@house/oil";');
  put("test/rooms.test.ts", 'const rooms = Bun.file("data/rooms.json");');
  put("Cargo.toml", '[workspace]\nmembers = ["crates/bell", "crates/rope"]\n');
  put("crates/bell/Cargo.toml", '[package]\nname = "bell"\n\n[dependencies]\nrope = { path = "../rope" }\n');
  put("crates/bell/src/main.rs", "fn main() {}");
  put("crates/rope/Cargo.toml", '[package]\nname = "rope"\n');
  put("crates/rope/src/lib.rs", "");
  put("test/bell.test.ts", 'const bell = `${root}/target/release/bell`;');
  put("test/other.test.ts", "export {};");
  put("times.json", JSON.stringify({ version: 1, files: { "test/slow.test.ts": 40_000, "test/quick.test.ts": 1000, "test/hall.test.ts": 2000, "test/oil.test.ts": 500, "test/rooms.test.ts": 500, "test/lamp-browser.test.ts": 100, "test/bell.test.ts": 700 } }));
  git("add", "-A");
  git("commit", "-qm", "one");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("what leads to what: imports, a package kept here by its name, a file by its path in quotes, and types apart", async () => {
  const leads = (await memoScope(() => leadsOf(root))).map((l) => `${l.from} ${l.how} ${l.to}`);
  expect(leads).toContain("test/hall.test.ts import src/hall.ts");
  expect(leads).toContain("test/oil.test.ts import packages/oil/src/index.ts");
  expect(leads).toContain("test/rooms.test.ts names data/rooms.json");
  expect(leads).toContain("test/types.test.ts types src/lamp.ts");
});

test("a spec that names a program cargo builds here is reached by an edit to its crate, or to a crate it needs", async () => {
  const leads = (await memoScope(() => leadsOf(root))).filter((l) => l.from === "test/bell.test.ts").map((l) => l.to).sort();
  expect(leads).toEqual(["crates/bell/Cargo.toml", "crates/bell/src/main.rs", "crates/rope/Cargo.toml", "crates/rope/src/lib.rs"]);
  edited("crates/rope/src/lib.rs");
  expect(chosen(100)).toEqual(["test/bell.test.ts"]);
});

test("the times bun test --timings keeps are read as milliseconds, and a map of seconds as before", async () => {
  expect((await readTimings(root, "times.json")).seconds.get("test/slow.test.ts")).toBe(40);
  put("plain.json", '{ "test/slow.test.ts": 40, "version": 1 }');
  expect((await readTimings(root, "plain.json")).seconds.get("test/slow.test.ts")).toBe(40);
});

test("the nearest specs come first, the cheapest among equals, until the time is spent; the rest is counted", () => {
  edited("src/lamp.ts");
  // slow and untimed do not fit in ten seconds; hall, two steps away, does.
  expect(chosen(10)).toEqual(["test/quick.test.ts", "test/hall.test.ts"]);
  const said = hs("repo", "at-stake", "--within", "10").out;
  expect(said).toContain("2 specs, 3 s by their kept times · 1 reached with no time kept, taken for slow");
  expect(said).toContain("2 further off, or longer than what is left");
  expect(said).toContain("1 that [assess.lanes] sends elsewhere");
  expect(chosen(100)).toEqual(["test/quick.test.ts", "test/slow.test.ts", "test/untimed.test.ts", "test/hall.test.ts"]);
});

test("a package, a data file and a changed spec lead to their specs; a changed spec runs whatever it takes", () => {
  edited("packages/oil/src/index.ts");
  expect(chosen(10)).toEqual(["test/oil.test.ts"]);
  edited("data/rooms.json");
  expect(chosen(10)).toEqual(["test/rooms.test.ts"]);
  edited("test/slow.test.ts");
  expect(chosen(10)).toEqual(["test/slow.test.ts"]);
});

test("half the time goes to what CI found red lately, by how often for its cost, though no import leads there; the rest to the nearest (NS-962)", () => {
  edited("src/lamp.ts");
  expect(hs("repo", "at-stake", "--within", "10").out).toContain("by nearness alone: no CI run kept here names a spec that failed");
  const DAY = 86_400_000;
  // [days ago, what failed]: rooms and gone twice, bell once and long ago, slow four times but it costs 40 s; the browser's spec is another lane's.
  const runs: [number, string[]][] = [[0, ["rooms", "gone", "slow", "lamp-browser"]], [1, ["rooms", "gone", "slow"]], [2, ["slow", "hall"]], [30, ["slow", "bell"]]];
  runs.forEach(([ago, red], i) => {
    const at = new Date(Date.parse("2026-12-28T08:00:00Z") - ago * DAY).toISOString();
    const tests = ["rooms", "gone", "slow", "bell", "hall", "lamp-browser", "other"].map((n) => ({ report: "j", file: `test/${n}.test.ts`, ms: 900, timed: "suite", cases: [{ name: "t", status: red.includes(n) ? "failed" : "passed", ms: 1 }] }));
    mkdirSync(join(root, ".git/haystack/mirror/github/tests"), { recursive: true });
    writeFileSync(join(root, `.git/haystack/mirror/github/tests/${i + 1}-1.json.gz`), gzipSync(JSON.stringify(tests)));
    appendFileSync(join(root, ".git/haystack/mirror/github/runs.ndjson"), `${JSON.stringify({ id: i + 1, attempt: 1, workflow: "CI", path: ".github/workflows/ci.yml", event: "push", branch: "b", sha: `s${i}`, conclusion: "failure", created_at: at, started_at: at, completed_at: at, observed_at: at, reports: "kept", jobs: [] })}\n`);
  });
  // Two seconds for the reds: rooms (0.5 s, twice), then bell (0.7 s, once, long ago); hall's 2 s no longer fit, and it is due by its import anyway.
  expect(chosen(4)).toEqual(["test/rooms.test.ts", "test/bell.test.ts", "test/quick.test.ts"]);
  const said = hs("repo", "at-stake", "--within", "4").out;
  expect(said).toContain("0.5 s  test/rooms.test.ts  red in 2 CI runs, last 2026-12-28");
  expect(said).toContain("0.7 s  test/bell.test.ts  red in 1 CI run, last 2026-11-28");
  expect(said).toContain("1.0 s  test/quick.test.ts  1 step away");
  expect(said).not.toContain("by nearness alone");
  // What is changed comes first, whatever CI said; a file that is gone and one given to another lane never do.
  edited("test/other.test.ts");
  expect(chosen(100)[0]).toBe("test/other.test.ts");
  expect(chosen(100).filter((s) => /gone|browser/.test(s))).toEqual([]);
  git("checkout", "-q", ".");
  expect(hs("repo", "at-stake", "--within", "10").out).toContain("nothing is changed since the trunk");
  // With no time kept of what is near, it is taken for as slow as the reds are, and never for free.
  edited("src/lamp.ts");
  put(".haystack", "");
  expect(chosen(4).length).toBe(4); // 0.9 s each, as CI timed them all
  put(".haystack", CONFIG);
  rmSync(join(root, ".git/haystack/mirror"), { recursive: true });
  rmSync(join(root, ".git/haystack/facts.db"), { force: true });
});

test("where no file of times is named, the one bun keeps at test/timings.json is read, and no other of that name", () => {
  edited("src/lamp.ts");
  put(".haystack", "");
  put("test/timings.json", JSON.stringify({ version: 1, files: { "test/quick.test.ts": 1000 } }));
  expect(hs("repo", "at-stake", "--within", "2").out).toContain("1.0 s  test/quick.test.ts");
  put("test/timings.json", '{ "laps": [1, 2] }');
  expect(hs("repo", "at-stake", "--within", "2").err).toContain("no time is kept");
  put(".haystack", CONFIG);
  rmSync(join(root, "test/timings.json"));
});

test("without a time it says how to keep them and chooses nothing, and what is not a number is refused", () => {
  edited("src/lamp.ts");
  put(".haystack", "");
  const r = hs("repo", "at-stake", "--within", "10");
  expect(r.code).toBe(1);
  expect(r.err).toContain('[assess] timings = "test/timings.json"');
  put(".haystack", CONFIG);
  for (const bad of ["soon", "0", "-5"]) expect(hs("repo", "at-stake", `--within=${bad}`).code).toBe(2);
  expect(hs("repo", "at-stake").out).toContain("hs repo at-stake --within 60");
});
