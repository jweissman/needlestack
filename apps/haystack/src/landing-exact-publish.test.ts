// NS-578: a publish must carry the exact commit the integration gate judged.
// All Git repositories and remotes in these tests are local and temporary.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dir, "cli.ts");
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: "fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
};
const git = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  expect(r.exitCode, r.stderr.toString()).toBe(0);
  return r.stdout.toString().trim();
};

function fixture(status?: (root: string, bare: string) => string, destination = "main") {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-publish-exact-")));
  const root = join(dir, "root");
  const bare = join(dir, "remote.git");
  mkdirSync(root);
  mkdirSync(bare);
  const hs = (...args: string[]) => {
    const r = Bun.spawnSync([process.execPath, cli, "--root", root, ...args], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const run = () => hs("landing", "run", "--apply", "--json");
  const state = () => JSON.parse(hs("landing", "queue", "--all", "--json").out).items[0].state as string;
  const gateLog = join(dir, "gated");
  const judge = join(dir, "judge.sh");
  writeFileSync(judge, `git rev-parse HEAD >> "${gateLog}"\ntest ! -e unjudged.txt\n`);
  let statusConfig = "";
  if (status) {
    const script = join(dir, "status.sh");
    writeFileSync(script, `if test -e "${gateLog}"; then\n${status(root, bare)}\nfi\nexit 0\n`);
    statusConfig = `trunk_status = "trunk"\n[support.trunk]\ncommand = ["sh", ${JSON.stringify(script)}]\n`;
  }
  git(root, "init", "-q", "-b", "main");
  git(bare, "init", "-q", "--bare", "-b", destination);
  writeFileSync(join(root, "README.md"), "# Fixture\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "first commit");
  const older = git(root, "rev-parse", "HEAD");
  writeFileSync(join(root, ".haystack"), `[land]
publish = "push"
${statusConfig}[support.check]
command = ["sh", ${JSON.stringify(judge)}]
[gate.land]
requires = ["repo:check"]
`);
  git(root, "add", ".");
  git(root, "commit", "-qm", "base");
  const base = git(root, "rev-parse", "HEAD");
  git(root, "remote", "add", "origin", bare);
  git(root, "push", "-qu", "origin", `main:refs/heads/${destination}`);
  git(root, "switch", "-qc", "change");
  writeFileSync(join(root, "change.txt"), "judged change\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "change");
  git(root, "switch", "-q", "main");
  const queued = hs("landing", "enqueue", "change", "--apply");
  expect(queued.code, queued.err + queued.out).toBe(0);
  return {
    dir, root, bare, base, older, state, run,
    remoteHead: () => git(bare, "rev-parse", `refs/heads/${destination}`),
    candidates: () => readFileSync(gateLog, "utf8").trim().split("\n"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("NS-578: publish the judged candidate to the configured upstream ref after local main advances", () => {
  const f = fixture((root) => `cd "${root}"
echo post-gate > unjudged.txt
git add unjudged.txt
git commit -qm 'after the gate'`, "integration");
  try {
    const result = f.run();
    const judged = f.candidates()[0]!;
    const localHead = git(f.root, "rev-parse", "main");
    expect(localHead).not.toBe(judged);
    expect(git(f.root, "log", "-1", "--format=%s")).toBe("after the gate");
    expect(result.code, result.err + result.out).toBe(0);
    expect(f.remoteHead()).toBe(judged);
    expect(f.state()).toBe("landed");
    expect(git(f.bare, "for-each-ref", "--format=%(refname)", "refs/heads")).toBe("refs/heads/integration");
  } finally {
    f.cleanup();
  }
});

test("NS-578: a changed upstream base cannot publish the original judgment even when a push could fast-forward", () => {
  const f = fixture((root, bare) => `git -C "${bare}" update-ref refs/heads/main "$(git -C "${root}" rev-parse main~2)"`);
  try {
    const result = f.run();
    expect(f.remoteHead()).toBe(f.older);
    expect(result.code, result.err + result.out).toBe(1);
    expect(f.state()).not.toBe("landed");
  } finally {
    f.cleanup();
  }
});

for (const interruption of ["before push", "after push"] as const) {
  test(`NS-578: restart reconciles an interruption ${interruption}`, async () => {
    const f = fixture();
    try {
      const pid = join(f.dir, "runner.pid");
      const reached = join(f.dir, "interrupted");
      const hook = interruption === "before push"
        ? join(f.root, ".git", "hooks", "pre-push")
        : join(f.bare, "hooks", "post-receive");
      writeFileSync(hook, `#!/bin/sh
touch "${reached}"
kill -KILL "$(cat "${pid}")"
exit 1
`, { mode: 0o755 });
      const child = Bun.spawn([process.execPath, cli, "--root", f.root, "landing", "run", "--apply"], {
        cwd: f.root, env, stdout: "ignore", stderr: "ignore",
      });
      writeFileSync(pid, String(child.pid));
      await child.exited;
      expect(existsSync(reached)).toBe(true);
      expect(child.signalCode).toBe("SIGKILL");
      rmSync(hook);
      const judged = f.candidates()[0]!;
      expect(f.remoteHead()).toBe(interruption === "before push" ? f.base : judged);
      expect(f.state()).not.toBe("landed");

      // Even a no-op push would invoke pre-push again.
      const retried = join(f.dir, "push-retried");
      writeFileSync(join(f.root, ".git", "hooks", "pre-push"), `#!/bin/sh\ntouch "${retried}"\n`, { mode: 0o755 });
      const result = f.run();
      if (interruption === "before push" && result.code !== 0) {
        // A conservative recovery may ask the operator to resume, but local ancestry
        // alone may never report publication while the remote still points at base.
        expect(f.state()).not.toBe("landed");
        expect(JSON.parse(result.out).stopped).toBeTruthy();
        expect(f.remoteHead()).toBe(f.base);
      } else {
        expect(result.code, result.err + result.out).toBe(0);
        expect(f.remoteHead()).toBe(judged);
        expect(f.state()).toBe("landed");
      }
      expect(f.candidates()).toEqual([judged]);
      if (interruption === "after push") expect(existsSync(retried)).toBe(false);
    } finally {
      f.cleanup();
    }
  }, 20_000);
}
