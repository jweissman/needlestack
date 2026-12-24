// NS-429: a receipt speaks for its revision, not for an edited worktree; landing history says it is local and recovers closures from git.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inputsChanged, receiptStale, worktreeDigest } from "./worktree.ts";
import type { Landing } from "./landing-record.ts";
import { recoveredClosures } from "./landing-history.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const REGISTER = "# Register\n\n| id | pri | state | what |\n| --- | --- | --- | --- |\n| T-1 | P2 | open | something |\n";
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-inputs-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n`);
  writeFileSync(join(root, "register.md"), REGISTER);
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  return root;
}

describe("worktree digest (NS-429)", () => {
  test("clean is clean; an edit, an untracked file and a further edit each change it; reverting returns to clean", () => {
    const root = repo();
    expect(worktreeDigest(root)).toBe("clean");
    writeFileSync(join(root, "register.md"), REGISTER + "\nedit\n");
    const a = worktreeDigest(root);
    expect(a).toStartWith("dirty:");
    expect(worktreeDigest(root)).toBe(a);
    writeFileSync(join(root, "register.md"), REGISTER + "\nedit two\n");
    expect(worktreeDigest(root)).not.toBe(a);
    sh(root, "checkout", "register.md");
    writeFileSync(join(root, "new.txt"), "x");
    expect(worktreeDigest(root)).toStartWith("dirty:");
    expect(inputsChanged("clean", worktreeDigest(root))).toBe(true);
    expect(receiptStale({ revision: "abc" }, "dirty:1")).toBe(true);
    expect(receiptStale({ revision: "abc+dirty" }, "dirty:1")).toBe(false);
  });
  test("not a repository: none, never a change", () => {
    const d = realpathSync(mkdtempSync(join(tmpdir(), "hs-nogit-")));
    expect(worktreeDigest(d)).toBe("none");
    expect(inputsChanged("clean", "none")).toBe(false);
  });
});

describe("stats and attention after the worktree changed (NS-429)", () => {
  test("a passing verify on a clean commit stops speaking once the register is edited", () => {
    const root = repo();
    expect(hs(root, "verify").code).toBe(0);
    const clean = JSON.parse(hs(root, "stats", "--json").out).gates.find((g: { capability: string }) => g.capability === "verify");
    expect(clean.status).toBe("passed");
    expect(clean.inputs_changed).toBeUndefined();
    expect(hs(root, "stats", "all").out).toMatch(/✓ verify\s+passed\s.* at [0-9a-f]+/);
    expect(hs(root, "attention").out).toContain("nothing needs you");

    writeFileSync(join(root, "register.md"), REGISTER + "\nedited, not committed\n");
    const json = JSON.parse(hs(root, "stats", "--json").out).gates.find((g: { capability: string }) => g.capability === "verify");
    expect(json).toMatchObject({ status: "passed", inputs_changed: true, current: "unknown", behind_head: false });
    const text = hs(root, "stats", "all").out;
    expect(text).toMatch(/\? verify\s+passed\s.* for [0-9a-f]+/);
    expect(text).toContain("current: unknown (worktree changed since");
    expect(text).not.toMatch(/✓ verify/);

    const att = hs(root, "attention").out;
    expect(att).toContain("Verification is out of date for this worktree");
    expect(att).not.toContain("nothing needs you");
    expect(JSON.parse(hs(root, "attention", "--json").out).needs[0].says).toContain("out of date");

    // Verifying the edited tree speaks for it again.
    hs(root, "verify");
    expect(JSON.parse(hs(root, "stats", "--json").out).gates.find((g: { capability: string }) => g.capability === "verify").inputs_changed).toBeUndefined();
  });
});

describe("hs landing history on a fresh clone (NS-429)", () => {
  test("says it is local to this checkout and lists closures recovered from git", () => {
    const origin = repo();
    sh(origin, "commit", "--quiet", "--allow-empty", "-m", "Land T-7 T-8: close their register items");
    sh(origin, "commit", "--quiet", "--allow-empty", "-m", "unrelated");
    const clone = realpathSync(mkdtempSync(join(tmpdir(), "hs-clone-")));
    sh(clone, "clone", "--quiet", origin, join(clone, "c"));
    const c = join(clone, "c");
    const text = hs(c, "landing", "history", "--days", "30");
    expect(text.code).toBe(0);
    expect(text.out).toContain("local to this checkout");
    expect(text.out).toContain("recovered from git");
    expect(text.out).toContain("closed: T-7, T-8");
    const j = JSON.parse(hs(c, "landing", "history", "--days", "30", "--json").out);
    expect(j.rows).toEqual([expect.objectContaining({ source: "git", status: "landed", closed: ["T-7", "T-8"] })]);
    // Nothing in range: still says where history lives.
    expect(hs(c, "landing", "history", "--days", "0").out).toContain("local to this checkout");
  });

  test("a closure in the same second as the window's start is outside it; one a local receipt covers is not recovered", () => {
    const root = repo();
    sh(root, "commit", "--quiet", "--allow-empty", "-m", "Land T-1: close its register item");
    const at = new Date(sh(root, "log", "-1", "--format=%cI"));
    expect(recoveredClosures(root, at, []).map((r) => r.closed)).toEqual([["T-1"]]);
    // git's --since is whole seconds and lets this commit through; the window, to the millisecond, does not.
    expect(recoveredClosures(root, new Date(at.getTime() + 500), [])).toEqual([]);
    const receipt = { status: "landed", head: "x", changes: [], closed: ["T-1"] } as unknown as Landing;
    expect(recoveredClosures(root, at, [receipt])).toEqual([]);
  });
});

