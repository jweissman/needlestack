// An id read from git's files is the one git says, in every state a repository is left in; where the files do not say, git is asked.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitOk, gitRaw, gitStrict } from "./git.ts";

const top = realpathSync(mkdtempSync(join(tmpdir(), "hs-ids-")));
afterAll(() => rmSync(top, { recursive: true, force: true }));
const asked = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? r.stdout.toString() : undefined;
};

test("HEAD and branches: the same answer as git's own, before and after a commit, a pack, a switch, in a worktree and where there is none", () => {
  const root = join(top, "repo");
  const tree = join(top, "tree");
  asked(top, "init", "-q", "-b", "main", root);
  const names = ["HEAD", "HEAD^{commit}", "HEAD~1", "main", "refs/heads/main", "refs/heads/main^{commit}", "refs/heads/a/b", "refs/heads/none", "refs/heads", "refs/tags/v1", "HEAD^{tree}"];
  // Each way of asking takes its turn, and the two that say yes or throw are held to git once: every name in every way in every state was 1,200 programs.
  const ways = [["--verify", "--quiet"], ["--verify", "-q"], ["--verify"]];
  let turn = 0;
  const same = (cwd: string, when: string, whole = false) => {
    for (const name of names) {
      const how = ways[turn++ % ways.length]!;
      const is = asked(cwd, "rev-parse", ...how, name);
      expect([when, name, gitRaw(cwd, "rev-parse", ...how, name)]).toEqual([when, name, is]);
      if (!whole) continue;
      expect(gitOk(cwd, "rev-parse", ...how, name)).toBe(is !== undefined);
      if (is) expect(gitStrict(cwd, "rev-parse", ...how, name)).toBe(is);
      else expect(() => gitStrict(cwd, "rev-parse", ...how, name)).toThrow();
    }
  };
  const commit = (cwd: string) => (writeFileSync(join(cwd, "a"), String(Math.random())), asked(cwd, "add", "-A"), asked(cwd, "commit", "-qm", "x"));
  same(root, "nothing committed");
  commit(root);
  same(root, "one commit");
  commit(root);
  asked(root, "branch", "a/b");
  asked(root, "tag", "-a", "v1", "-m", "v1");
  asked(root, "pack-refs", "--all");
  same(root, "packed");
  commit(root);
  same(root, "packed, and moved since", true);
  asked(root, "worktree", "add", "-q", tree, "a/b");
  commit(tree);
  same(tree, "a worktree");
  same(root, "beside a worktree");
  asked(root, "checkout", "-q", "--detach", "HEAD~1");
  same(root, "detached");
  asked(root, "symbolic-ref", "refs/heads/none", "refs/heads/main");
  same(root, "a branch that names another");
});
