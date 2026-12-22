// NS-563: a lane's working copy without the paths [lanes] names, in a worktree and in an isolated clone.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sparsePatterns } from "./lanes.ts";

const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const run = (cwd: string, ...argv: string[]) => {
  const p = Bun.spawnSync(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env });
  return { code: p.exitCode, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
};
const hs = (cwd: string, ...a: string[]) => run(cwd, "bun", join(import.meta.dir, "cli.ts"), ...a);

for (const kind of ["worktree", "clone"])
  test(`a lane is made without the paths [lanes] names, as a ${kind}, and lands what it changed`, () => {
    const root = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-sparse-"))), "room");
    for (const d of ["assets/big", "src/assets", "docs"]) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, "assets/big/paint.png"), "paint");
    writeFileSync(join(root, "src/assets/small.txt"), "kept");
    writeFileSync(join(root, "docs/r.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| X-1 | a | feature | open | P1 |\n");
    writeFileSync(join(root, ".haystack"), `[register]\nsources = ["docs/r.md"]\n[lanes]\nwithout = ["assets/"]\n[land]\nclone_under_mb = ${kind === "clone" ? 1000 : 0}\n[gate.land]\nrequires = ["lint"]\n`);
    run(root, "git", "init", "-q", "-b", "main");
    run(root, "git", "add", "-A");
    run(root, "git", "commit", "-qm", "room");

    const thin = hs(root, "lane", "add", "X-1");
    expect([thin.code, thin.out.split("\n")[0]]).toEqual([0, `X-1: ${kind} on lane/x-1`]);
    expect(thin.err).toContain("without assets/ (--full has them all)");
    const at = thin.out.split("\n").at(-1)!;
    expect([existsSync(join(at, "assets")), existsSync(join(at, "src/assets/small.txt")), existsSync(join(at, "docs/r.md"))]).toEqual([false, true, true]);
    // What is left out is not a deletion, and no other working copy is thinned.
    expect(run(at, "git", "status", "--porcelain").out).toBe("");
    expect([existsSync(join(root, "assets/big/paint.png")), run(root, "git", "status", "--porcelain").out]).toEqual([true, ""]);

    writeFileSync(join(at, "src/new.txt"), "new");
    run(at, "git", "add", "-A");
    run(at, "git", "commit", "-qm", "X-1: new");
    const landed = hs(root, "land", "X-1");
    expect([landed.code, landed.out]).toEqual([0, expect.stringContaining("landed on main")]);
    expect(run(root, "git", "ls-files", "assets", "src").out.split("\n")).toEqual(["assets/big/paint.png", "src/assets/small.txt", "src/new.txt"]);

    const full = hs(root, "lane", "add", "all", "--full");
    expect(existsSync(join(full.out.split("\n").at(-1)!, "assets/big/paint.png"))).toBe(true);
    const other = hs(root, "lane", "add", "less", "--without", "src", "--without", "docs");
    const o = other.out.split("\n").at(-1)!;
    expect(["assets", "src", "docs"].map((d) => existsSync(join(o, d)))).toEqual([true, false, false]);
  }, 30_000);

test("a path left out is one inside the repository, and never a pattern", () => {
  expect(sparsePatterns(["assets/", "./a/b"])).toEqual(["/*", "!/assets", "!/a/b"]);
  for (const bad of ["../x", "", "/", "*.png", "!x"]) expect(() => sparsePatterns([bad])).toThrow("a path inside the repository");
});
