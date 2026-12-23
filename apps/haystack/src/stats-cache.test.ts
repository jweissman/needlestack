// NS-521: hs stats reads. It keeps what it computed under a key made without git, it expires, it follows a change to
// what it reads, and a read never writes evidence or a reading.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { commonDirOf, gitDirOf } from "./gitmemo.ts";
import { readStatsCache, statsKey, TTL_MS, writeStatsCache } from "./stats-cache.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-statscache-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};
const hs = (...args: string[]) => Bun.spawnSync([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe" }).stdout.toString();

const register = (n: number) => `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n${Array.from({ length: n }, (_, k) => `| R-${k + 1} | item ${k + 1} | feature | open | P2 | runtime |`).join("\n")}\n`;

function fixture() {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  write(".haystack", `[repository]\n[register]\nsources = ["docs/register.md"]\n[missions]\nregister = "docs/missions.md"\ndir = "docs/missions"\n`);
  write("docs/register.md", register(3));
  write("docs/missions.md", `| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | keen-otter | active | 2026-12-01 | | docs/missions/1/alpha/r1/brief.md |\n`);
  write("docs/missions/1/alpha/r1/brief.md", `---\ngoal: "G"\ntargets:\n  - "pins"\n  - "register: no open P0 in runtime"\nepics: []\ninitiatives: []\nscope: "capability = runtime"\n---\n\nProse.\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "init");
}

test("git's directories are read from .git: a plain checkout and a linked worktree, no process", () => {
  fixture();
  expect(gitDirOf(root)).toBe(join(root, ".git"));
  expect(commonDirOf(root)).toBe(join(root, ".git"));
  const wt = `${root}-wt`;
  try {
    git("worktree", "add", "-q", wt, "-b", "side");
    // What git itself says, which on macOS is the real path of a temp folder.
    const ask = (flag: string) => Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", flag], { cwd: wt }).stdout.toString().trim();
    expect(commonDirOf(wt)).toBe(ask("--git-common-dir"));
    expect(gitDirOf(wt)).toBe(ask("--git-dir"));
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
});

test("the key follows the files the report reads, and an entry expires", async () => {
  fixture();
  const config = await readHaystackConfig(root);
  const key = statsKey(root, config, "a")!;
  expect(statsKey(root, config, "a")).toBe(key);
  expect(statsKey(root, config, "b")).not.toBe(key); // --days is part of it
  writeStatsCache(root, key, { n: 1 }, 1_000);
  expect(readStatsCache(root, key, 1_000 + TTL_MS - 1)).toEqual({ n: 1 });
  expect(readStatsCache(root, key, 1_000 + TTL_MS)).toBeUndefined();
  write("docs/register.md", `${register(4)}\n`);
  expect(statsKey(root, config, "a")).not.toBe(key);
  expect(readStatsCache(root, statsKey(root, config, "a"), 1_001)).toBeUndefined();
  git("commit", "-qam", "more");
  expect(statsKey(root, config, "a")).not.toBe(key); // HEAD moved
});

test("a repeat hs stats is the cached answer; a register edit shows at once; a read keeps no evidence and no readings", () => {
  fixture();
  const first = hs("stats");
  expect(first).toContain("3 open");
  expect(first).toContain("  mission  keen-otter · ");
  expect(hs("stats")).toBe(first);
  write("docs/register.md", register(5));
  expect(hs("stats")).toContain("5 open");
  const state = join(root, ".git", "haystack");
  expect(existsSync(join(state, "stats-cache.json"))).toBe(true);
  // The mission's targets were judged to print the readiness line; none of it was kept.
  expect(existsSync(join(state, "evidence"))).toBe(false);
  expect(existsSync(join(state, "readings.ndjson"))).toBe(false);
  expect(existsSync(join(state, "receipts.ndjson"))).toBe(false);
});

// NS-607: the key covered broad trees but not the proof files the atlas references, so a renamed test was served as present.
test("a test a pin names is renamed: the next hs stats proof says it is gone, with no --fresh", () => {
  fixture();
  write(".haystack", `[repository]\n[register]\nsources = ["docs/register.md"]\n[atlas]\nsource = "docs/atlas.md"\n`);
  write("docs/atlas.md", "## I. Things\n### A. Runtime\n- `runtime` Runtime\n  - pin: it works → test/a.test.ts › one\n");
  write("test/a.test.ts", `import { test } from "bun:test";\ntest("one", () => {});\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "atlas");
  expect(hs("stats", "proof")).toContain("proof gone    0");
  write("test/a.test.ts", `import { test } from "bun:test";\ntest("renamed", () => {});\n`);
  const cached = hs("stats", "proof");
  expect(cached).toContain("proof gone    1");
  expect(hs("stats", "proof", "--fresh")).toBe(cached);
});

test("stats --json keeps readiness with the rest: asked again with nothing changed, it reads nothing more, and a text report's answer gains it (NS-645)", () => {
  fixture();
  const reads = (...args: string[]) => {
    const r = Bun.spawnSync([process.execPath, CLI, "--root", root, "stats", ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_COUNT_READS: "1" } });
    return { out: r.stdout.toString(), counts: JSON.parse(r.stderr.toString().trim().split("\n").at(-1)!) as Record<string, number> };
  };
  hs("stats"); // text first: it keeps the report without readiness
  const first = reads("--json");
  expect(JSON.parse(first.out).readiness.asked_for).toBeNumber();
  const again = reads("--json");
  expect(again.out).toBe(first.out);
  expect(Object.values(again.counts).reduce((a, b) => a + b, 0)).toBe(0);
  write("docs/register.md", register(4));
  expect(JSON.parse(reads("--json").out).readiness).toBeDefined(); // an edit is a new report, readiness and all
});
