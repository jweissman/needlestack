// NS-797: a register whose provider gave nothing was not read. No front page may answer as if it were empty.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
const run = (...a: string[]) => {
  const p = Bun.spawnSync(a, { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const hs = (...a: string[]) => run(process.execPath, CLI, ...a);
const provider = (body: string) => writeFileSync(join(root, "provider.sh"), body);

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-unread-"));
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["provider:native"]\n\n[provider.native]\ncommand = "sh provider.sh"\n');
  // As in a clone with nothing installed: the provider starts, and cannot find what it needs.
  provider("echo 'Cannot find module formulas.json' >&2; exit 1\n");
  run("git", "init", "-q", "-b", "main");
  run("git", "add", "-A");
  run("git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a repository read through a provider");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a register that was not read is never answered as an empty one: next says what to run, readiness gives no number, and every page says it left it out (NS-797)", () => {
  // Before anything ran the provider, and after it ran and failed.
  for (const why of ["", "Cannot find module formulas.json"]) {
    const next = JSON.parse(hs("next", "--json").out).options;
    expect([next[0].intent, next[0].command]).toEqual(["fix", "hs verify"]);
    expect(next[0].why).toContain("the register was not read: provider:native: ");
    expect(next[0].why).toContain(why);
    expect(hs("next").out).not.toContain("nothing needs you");
    for (const form of [["readiness"], ["readiness", "--short"], ["readiness", "--json"]]) {
      const r = hs(...form);
      expect([r.code, r.out]).toEqual([2, ""]);
      expect(r.err).toContain("the register was not read, so there is no readiness to give: provider:native: ");
    }
    // The measures a repository shows are its own, and need no register (NS-798).
    const measures = hs("readiness", "measures");
    expect([measures.code, measures.out]).toEqual([0, expect.stringContaining("READINESS measures")]);
    expect(hs("doctor").out).toMatch(/register +✗ not read: provider:native: /);
    for (const page of [["register", "punchlist"], ["news"], ["decide"], ["atlas"], ["stats"]]) expect(`${page.join(" ")}: ${hs(...page).err}`).toContain("hs: the register was not read, so what is above leaves it out: provider:native: ");
    // Bare hs answers from what stats kept, and says it in its first line.
    expect(hs().out).toContain("1 register fault");
    hs("verify");
  }
}, 60_000);

test("a register that was read, though it holds nothing, is an empty one, and nothing more is said (NS-797)", () => {
  provider(`printf '{"schema":1,"revision":"%s","pins":[],"items":[]}' "$(git rev-parse HEAD)"\n`);
  hs("verify");
  expect(hs("next").out).toBe("✓ nothing needs you: hs stats for where things stand\n");
  expect(hs("register", "punchlist").err).toBe("");
}, 30_000);
