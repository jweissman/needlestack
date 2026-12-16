// NS-617: after a landing that stays on local trunk, bare hs and hs next say trunk is ahead of its upstream.
import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
const hs = (cwd: string, ...a: string[]) => Bun.spawnSync(["bun", CLI, "--root", cwd, ...a], { cwd, stdout: "pipe", stderr: "pipe" }).stdout.toString();

test("trunk ahead of its upstream: bare hs and hs next say git push; in step it says nothing", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-ahead-")));
  const remote = realpathSync(mkdtempSync(join(tmpdir(), "hs-ahead-remote-")));
  sh(remote, "init", "--quiet", "--bare", "-b", "main");
  sh(root, "init", "--quiet", "-b", "main");
  sh(root, "remote", "add", "origin", remote);
  writeFileSync(join(root, "register.md"), "# r\n");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n`);
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  sh(root, "push", "--quiet", "-u", "origin", "main");
  expect(hs(root)).not.toContain("git push");
  for (const n of ["a", "b"]) {
    writeFileSync(join(root, n), n);
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", n);
  }
  expect(hs(root)).toContain("main is 2 ahead of origin/main: git push");
  expect(hs(root, "next")).toMatch(/ship\s+git push/);
  sh(root, "push", "--quiet");
  expect(hs(root)).not.toContain("git push");
}, 30_000);
