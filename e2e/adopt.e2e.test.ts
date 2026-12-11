// Adopting hs in a repository that already has its own register and its own support door (examples/kestrel):
// the journey in docs/adopt.md, through the real CLI. Nothing here uses needlestack's own conventions.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fixture, type Fixture } from "./harness.ts";

describe("adopting an existing repository", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture({}, "kestrel")));
  afterAll(() => f.cleanup());

  test("before init, hs reads the repository as init would and says so once", async () => {
    const stats = await f.hs("stats", "all");
    expect(stats.code).toBe(0);
    expect(stats.stderr).toContain("no .haystack yet; reading this repository as `hs init` would");
    // The register's own words: fixed and wontfix are closed, not unknown and not open.
    expect(stats.stdout).toContain("5 work items · 3 open · 0 active · 2 closed   (doc/bugs.md)");
    // Ages from the dates the register writes, not from the day it entered git.
    expect(stats.stdout).toMatch(/oldest {5}KS-201 \(\d{2,}d\)/);
    // People own items; needle's "for human" does not leak into a repository without agents.
    expect(stats.stdout).toContain("KS-101 dana Trailing commas crash the tokenizer");
    expect(stats.stdout).not.toContain("for human");
    const verify = await f.hs("verify");
    expect(verify.code).toBe(0);
  });

  test("init proposes the register in its own words, the support wrapper, its landing and its baselines", async () => {
    const r = await f.hs("init");
    expect(r.stdout).toContain('[register]\nsources = ["doc/bugs.md"]\nstates = { closed = ["fixed", "wontfix"] }');
    expect(r.stdout).toContain('[support.land]\ndescription = "script/support land"\ncommand = "script/support land \\"$@\\""\nshell = true\npermissions = ["repository:write"]');
    expect(r.stdout).toContain('[support.test]\ndescription = "script/support test"');
    expect(r.stdout).toContain('[land]\nsupport = "land"');
    expect(r.stdout).toContain("Held numbers already checked in: test/perf-baseline.json");
    // The package script that only calls the wrapper is not proposed twice, and CI's step is covered.
    expect(r.stdout).not.toContain("[support.check-fast]");
    expect(r.stdout).not.toContain("steps not named above");
    // NS-373: the shortlist leaves the batch arm out (found, not proposed); the rest of this file runs it through
    // the repository's own door, so it keeps every task with --all-support.
    expect(r.stdout).not.toContain("[support.batch]");
    expect(r.stdout).toMatch(/# Also found, not proposed \(\d+\): .*batch/);
    expect((await f.hs("init", "--apply", "--all-support")).stdout).toContain("wrote .haystack");
  });

  test("the register shows and writes the repository's words", async () => {
    const list = await f.hs("register");
    expect(list.stdout).toContain("KS-202   P3  defect      wontfix gc");
    expect((await f.hs("register", "--state", "closed")).stdout.trim().split("\n").filter((l) => l.startsWith("KS-")).map((l) => l.split(/\s+/)[0])).toEqual(["KS-102", "KS-202"]);
    const set = await f.hs("register", "set", "KS-101", "--state", "closed", "--apply");
    expect(set.stdout).toContain("set KS-101 state open → fixed (closed)");
    expect(await f.read("doc/bugs.md")).toMatch(/\| KS-101 \| Trailing commas crash the tokenizer \| playtest \| dana \| fixed \(\d{4}-\d{2}-\d{2}\) \| P1 \| tokenizer \|/);
    const lint = await f.hs("lint", "--json");
    expect(lint.json().errors).toEqual([]);
    // NS-328: the kestrel door proposes tasks named land, release and lint (built-ins win `hs NAME`), and script/support
    // is an executable with no '# hs:' line; lint says both, and nothing else.
    const warnings: { rule: string; message: string }[] = lint.json().warnings;
    expect(warnings.map((w) => w.rule).filter((r) => r !== "support-name-collision" && r !== "support-script-undescribed")).toEqual([]);
    expect(warnings.filter((w) => w.rule === "support-script-undescribed")).toHaveLength(1);
  });

  test("the atlas is the register's own areas until someone authors one", async () => {
    const atlas = (await f.hs("atlas", "--json")).json();
    expect(atlas.nodes.map((n: { title: string }) => n.title)).toEqual(["Parser", "Runtime"]);
  });

  test("support runs through the repository's own door, with its words as data", async () => {
    const land = await f.hs("land", "feature-x");
    expect(land.code).toBe(0);
    expect(land.stdout).toContain("landing feature-x: rebase on main");
    const batch = await f.hs("batch", "a", "b; echo injected");
    expect(batch.stdout).toContain("batching a b; echo injected:");
    expect(batch.stdout).not.toMatch(/^\s*│ injected/m);
    expect((await f.hs("test")).code).toBe(0);
    const unknown = await f.hs("frobnicate");
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain('no command or support task "frobnicate"');
  });
});

describe("a repository with no register yet", () => {
  let f: Fixture;
  beforeAll(() => {
    f = fixture({}, "kestrel");
    f.git("rm", "-q", "doc/bugs.md");
    f.git("commit", "-qm", "no register");
  });
  afterAll(() => f.cleanup());

  test("verify passes, and the first item starts the register", async () => {
    expect((await f.hs("verify")).code).toBe(0);
    expect((await f.hs("init")).stdout).toContain('sources = ["docs/register.md"]   # not there yet');
    await f.hs("init", "--apply");
    expect((await f.hs("stats", "all")).stdout).toContain("no items yet: hs register add");
    expect((await f.hs("register", "add", "--id", "KS-1", "--what", "first thing", "--apply")).code).toBe(0);
    expect(await f.read("docs/register.md")).toContain("| KS-1 | first thing | defect | open | P2 |  |  |");
    expect((await f.hs("verify")).code).toBe(0);
  });
});

