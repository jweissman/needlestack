// NS-589..NS-593: the first hour with landing, from a cold run: a bun project with one test, a bare local remote, three
// branches (one breaks the test). init, enqueue, run, then next and retire. Temp repositories, no network.
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const CLI = join(import.meta.dir, "cli.ts");
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

test("a newcomer's first hour: init proposes the landing setup, land works at once, a run says it did not push, next shows the failed entry and retire clears it", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-qs-")));
  const remote = realpathSync(mkdtempSync(join(tmpdir(), "hs-qs-remote-")));
  sh(remote, "init", "--bare", "--quiet", "-b", "main");
  sh(root, "init", "--quiet", "-b", "main");
  const pkg = JSON.stringify({ name: "x", scripts: { test: "bun test" } }, null, 2) + "\n";
  writeFileSync(join(root, "package.json"), pkg);
  writeFileSync(join(root, "a.test.ts"), 'import { test, expect } from "bun:test";\ntest("a", () => expect(1).toBe(1));\n');
  sh(root, "add", "-A");
  sh(root, "commit", "--quiet", "-m", "base");
  sh(root, "remote", "add", "origin", remote);
  sh(root, "push", "--quiet", "origin", "main");
  for (const b of ["good-a", "bad-b", "good-c"]) {
    sh(root, "checkout", "--quiet", "-b", b, "main");
    if (b === "bad-b") writeFileSync(join(root, "a.test.ts"), 'import { test, expect } from "bun:test";\ntest("a", () => expect(1).toBe(2));\n');
    else writeFileSync(join(root, `${b}.txt`), b);
    sh(root, "add", "-A");
    sh(root, "commit", "--quiet", "-m", b);
  }
  sh(root, "checkout", "--quiet", "main");

  // NS-591, NS-592: the proposal carries the landing setup; the user's test script is not rewritten.
  const proposal = hs(root, "init").out;
  expect(proposal).toContain("[gate.land]");
  expect(proposal).toContain('requires = ["lint", "pins", "ratchets", "boundaries", "repo:test"]');
  expect(proposal).toContain('# publish = "push"');
  expect(proposal).toContain("proposed, not written:");
  expect(hs(root, "init", "--apply").code).toBe(0);
  const written = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  expect(written.scripts.test).toBe("bun test");
  expect(written.scripts.haystack).toBe("hs verify");
  sh(root, "add", "-A");
  sh(root, "commit", "--quiet", "-m", "hs init");

  // NS-589: before anything is queued, next and bare hs offer the branches ahead of trunk.
  expect(hs(root, "next").out).toMatch(/ship\s+hs landing enqueue \S+,\S+,\S+ --batch --apply/); // NS-602: three unowned branches offer the batch
  expect(hs(root).out).toMatch(/next: 3 branches ahead of trunk: hs landing enqueue \S+ --batch --apply/);
  // NS-591: with nothing else written, land works.
  const dry = hs(root, "land", "good-a", "--dry-run");
  expect(dry.code).toBe(0);

  const origin = () => sh(remote, "rev-parse", "main");
  const before = origin();
  expect(hs(root, "landing", "enqueue", "good-a,bad-b,good-c", "--batch", "--apply").code).toBe(0);
  const run = hs(root, "landing", "run", "--apply");
  // NS-590: said plainly, and origin really is unchanged.
  expect(run.out).toContain("on local main only, not pushed");
  expect(run.out).toContain('[land] publish = "push" pushes');
  expect(run.out).not.toContain("trunk status not declared");
  expect(origin()).toBe(before);

  // NS-589, NS-593: the left-out entry is failed; next offers resume and retire; retiring clears it.
  const failed = (JSON.parse(hs(root, "landing", "queue", "--json").out) as { items: { id: string; state: string }[] }).items.find((i) => i.state === "failed");
  expect(failed).toBeTruthy();
  const fix = (JSON.parse(hs(root, "next", "--json").out) as { options: { intent: string; command: string; why: string }[] }).options.find((o) => o.intent === "fix")!;
  expect(fix.why).toContain(`hs landing retire ${failed!.id}`);
  expect(hs(root).out).toContain(`resume or retire ${failed!.id}`);
  expect(hs(root, "landing", "retire", failed!.id, "--reason", "bad-b is abandoned", "--apply").code).toBe(0);
  expect(hs(root, "landing", "queue").out).not.toContain(failed!.id);
  expect(hs(root, "next", "--json").out).not.toContain(failed!.id);
}, 120_000);
