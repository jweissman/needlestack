// NS-974: a question about pins looks again only at what may have moved, and what it takes as known is what git and Bun.Glob would say.
import { expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { memoScope } from "./gitmemo.ts";
import { Looks } from "./looks.ts";
import { World } from "./proofs.ts";

const git = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const put = (root: string, path: string, text = `${path}\n`) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
function repo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-settled-")));
  git(root, "init", "--quiet", "-b", "main");
  put(root, "a/one.test.ts"), put(root, "a/b/two.ts"), put(root, "c/three.test.ts");
  git(root, "add", "."), git(root, "commit", "--quiet", "-m", "one");
  return root;
}

const ASKED = ["rev-parse --short HEAD", "rev-parse --path-format=absolute --git-common-dir", "status --porcelain --untracked-files=no", "diff --quiet --no-ext-diff HEAD", "config --get user.name"];

test("what a settled look takes as known is what git says, in each state of a checkout", async () => {
  const root = repo();
  const linked = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-settled-tree-"))), "w");
  git(root, "worktree", "add", "--quiet", linked);
  mkdirSync(join(root, "inner")), git(join(root, "inner"), "init", "--quiet"); // a repository of its own in the checkout
  const agree = async (at: string, state: string, spared?: number) => {
    for (const cwd of [".", "a", ...(at === root ? ["inner"] : [])]) {
      const inputs = ASKED.map((q) => ["q", JSON.stringify([cwd, q.split(" ")]), ""] as [string, string, string]);
      const asked = await new World(at).all(inputs as never);
      const [known, spawned] = await memoScope(async () => {
        const spy = spyOn(Bun, "spawn");
        const world = await new World(at, true).all(inputs as never);
        const n = spy.mock.calls.length;
        spy.mockRestore();
        return [world, n] as const;
      });
      for (const [how, path] of inputs) expect(`${state} ${path} ${known.state(how, path)}`).toBe(`${state} ${path} ${asked.state(how, path)}`);
      if (cwd === "." && spared !== undefined) expect(spawned).toBe(ASKED.length - spared);
    }
  };
  for (const at of [root, linked]) {
    await agree(at, "clean", 4);
    put(at, "new.ts");
    await agree(at, "untracked", 4);
    put(at, "a/b/two.ts", "changed\n");
    await agree(at, "changed", 2);
    git(at, "add", ".", ":!inner");
    await agree(at, "staged", 2);
    git(at, "commit", "--quiet", "-m", "two");
    await agree(at, "committed", 4);
    git(at, "rm", "--quiet", "a/b/two.ts");
    await agree(at, "deleted", 2);
  }
});

test("a look that is not settled asks git everything, though a status is at hand", async () => {
  const root = repo();
  await memoScope(async () => {
    const spy = spyOn(Bun, "spawn");
    await new World(root).all(ASKED.map((q) => ["q", JSON.stringify([".", q.split(" ")]), ""]) as never);
    expect(spy.mock.calls.length).toBe(ASKED.length);
    spy.mockRestore();
  });
});

test("a pattern of the whole checkout is kept until a name in a folder that is not hidden moves, and then says what a scan says", () => {
  const root = repo();
  put(root, "node_modules/.bun/p/x.test.ts"), mkdirSync(join(root, "node_modules/@s"), { recursive: true });
  symlinkSync("../.bun/p", join(root, "node_modules/@s/p"));
  const later = Date.now() + 60_000; // so that what was made just now is old enough to be kept
  const scan = (pattern: string) => [...new Bun.Glob(pattern).scanSync({ cwd: root })].sort().join(" ");
  const look = (pattern: string, at: number) => {
    let scans = 0;
    const looks = new Looks(root, at);
    const said = looks.of(`g${pattern}`, root, "open", () => (scans++, scan(pattern)));
    looks.keep();
    return { said, scans };
  };
  for (const pattern of ["**/*.test.ts", "{a,c}/**/*.test.ts"]) {
    look(pattern, later);
    const steps: [string, () => void, number][] = [
      ["nothing", () => {}, 0],
      ["text alone", () => put(root, "a/one.test.ts", "other\n"), 0],
      ["a hidden folder", () => put(root, ".hid/deep/h.test.ts"), 1], // the root's own names moved
      ["below a hidden folder", () => put(root, ".hid/deep/i.test.ts"), 0],
      ["a new file, deep", () => put(root, "a/b/n.test.ts"), 1],
      ["a new folder", () => put(root, "a/b/d/e/n.test.ts"), 1],
      ["a file that is gone", () => unlinkSync(join(root, "a/b/n.test.ts")), 1],
      ["a time set back", () => (put(root, "c/back.test.ts"), utimesSync(join(root, "c"), 1, 1)), 1],
      ["folders that are gone", () => (rmSync(join(root, "a/b/d"), { recursive: true }), rmSync(join(root, "c/back.test.ts")), rmSync(join(root, ".hid"), { recursive: true })), 1],
    ];
    for (const [what, move, scans] of steps) {
      move();
      expect({ what, ...look(pattern, later) }).toEqual({ what, said: scan(pattern), scans });
    }
  }
  // Any other link may be the folder a pattern names, whose files move unseen: nothing is kept.
  symlinkSync(mkdtempSync(join(tmpdir(), "hs-settled-out-")), join(root, "d"));
  look("{a,d}/**/*.test.ts", later);
  expect(look("{a,d}/**/*.test.ts", later).scans).toBe(1);
});
