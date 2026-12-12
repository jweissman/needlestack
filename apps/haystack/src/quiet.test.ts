// NS-485: quiet when all is well. hs stats is a summary with sections on request; a passing check is one line.
import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");

function repo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-quiet-")));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n`);
  writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| T-1 | one | defect | open | P1 |\n");
  git("add", ".");
  git("commit", "-qm", "base");
  return root;
}
const hs = (root: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, env: { ...process.env, NO_COLOR: "1", HAYSTACK_RUNNER: "local:test" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

test("hs stats is a few lines and points at its sections; a section shows that part in full", () => {
  const root = repo();
  const s = hs(root, "stats");
  expect(s.code).toBe(0);
  const lines = s.out.trimEnd().split("\n");
  expect(lines.length).toBeLessThanOrEqual(7);
  expect(s.out).toContain("1 open (1 with no owner) · 1 P1");
  expect(s.out).toContain("hs stats register");
  expect(s.out).not.toContain("REGISTER");
  expect(hs(root, "stats", "register").out).toContain("REGISTER");
  expect(hs(root, "stats", "all").out).toContain("GATES");
  // NS-512: the sprint section; `plan` is its quiet old name.
  expect(hs(root, "stats", "sprint").code).toBe(0);
  expect(hs(root, "stats", "plan").out).toBe(hs(root, "stats", "sprint").out);
  // NS-522: proof is the section's name; `evidence` is its quiet old one.
  expect(hs(root, "stats", "proof").out).toContain("PROOF");
  expect(hs(root, "stats", "evidence").out).toBe(hs(root, "stats", "proof").out);
  // The summary opens with one plain sentence; kinds count open items.
  expect(s.out.split("\n")[1]).toMatch(/^  no lanes in flight; nothing blocked; next: /);
  expect(hs(root, "stats", "register").out).toMatch(/kinds +open .*\(all time: /);
  const bad = hs(root, "stats", "nope");
  expect(bad.code).toBe(2);
  expect(bad.err).toContain("register, sprint, gates, proof, recent, news, attention, health, doctor or all");
});

test("a passing check is one line: the verdict and where it was judged", () => {
  const root = repo();
  const v = hs(root, "verify");
  expect(v.code).toBe(0);
  const lines = v.out.trimEnd().split("\n");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^✓ verify passed .* on local:test/);
});
