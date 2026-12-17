// NS-374: commands that make worktrees or run checks say so on stderr before they start; --json stdout stays clean.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { announcement } from "./announce.ts";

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
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-ns374-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n[gate.land]\nrequires = ["repo:ok"]\n[support.ok]\ncommand = "true"\npermissions = ["repository:read"]\n[provider.p]\ncommand = "echo nothing"\n`);
  writeFileSync(join(root, "register.md"), "# Register\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  sh(root, "checkout", "--quiet", "-b", "one");
  writeFileSync(join(root, "one.txt"), "one\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "one");
  sh(root, "checkout", "--quiet", "main");
  return root;
}

describe("NS-374: say what a command will make and run before it starts", () => {
  test("the line names what is created and run, and the last run's time only when known", () => {
    expect(announcement("land one runs the gate")).toBe("hs: land one runs the gate");
    expect(announcement("land one runs the gate", 12_300)).toBe("hs: land one runs the gate; the last run took 12s");
  });

  test("hs land --dry-run prints the line on stderr, the time of the last run the second time, and --json stdout is unchanged", () => {
    const root = repo();
    const first = hs(root, "land", "one", "--dry-run", "--json");
    expect(first.err).toMatch(/^hs: land one predicts the landing: .*worktree.*land gate/m);
    expect(first.err).not.toContain("the last run took");
    expect(() => JSON.parse(first.out)).not.toThrow();
    const second = hs(root, "land", "one", "--dry-run", "--json");
    expect(second.err).toContain("the last run took");
    // The dry run makes a trial commit whose sha carries the clock: two runs a second apart differ there, not in substance.
    const strip = (s: string) => JSON.parse(s, (k, v) => (["id", "at", "created", "receipt", "durationMs", "timing", "revision", "head", "judged"].includes(k) ? undefined : v));
    expect(strip(second.out)).toEqual(strip(first.out));
  }, 60_000);

  test("hs provider check prints the line on stderr; --json stdout is still only JSON", () => {
    const root = repo();
    const r = hs(root, "provider", "check", "--command", "echo nothing", "--no-worktree", "--json");
    expect(r.err).toMatch(/^hs: provider check runs the provider's command/m);
    expect(() => JSON.parse(r.out)).not.toThrow();
  }, 60_000);

  test("hs adopt parity prints the line on stderr before it runs; --json stdout is still only JSON", () => {
    const root = repo();
    const r = hs(root, "adopt", "parity", "--json");
    expect(r.err).toMatch(/^hs: adopt parity creates a throwaway git worktree/m);
    if (r.out.trim()) expect(() => JSON.parse(r.out)).not.toThrow();
  }, 120_000);
});
