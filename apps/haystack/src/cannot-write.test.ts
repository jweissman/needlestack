// NS-585: where hs may not write to .git (a sandboxed agent), it says where it could not write and what to do, not a bare system error.
import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, realpathSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HS = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const sh = (cwd: string, argv: string[]) => Bun.spawnSync(argv, { cwd, env: { ...process.env, HAYSTACK_TELEMETRY: "off" }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });

test.skipIf(process.getuid?.() === 0)("where .git may not be written, a command that needs it says where and what to do, and a read still answers (NS-585)", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-ro-")));
  writeFileSync(join(root, "register.md"), "| id | what | kind | state |\n| --- | --- | --- | --- |\n| X-1 | a thing | defect | open |\n");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start"]]) sh(root, ["git", ...a]);
  const git = join(root, ".git");
  const dirs = [git, ...readdirSync(git, { recursive: true, withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(d.parentPath, d.name))];
  dirs.forEach((d) => chmodSync(d, 0o555));
  try {
    const hs = (...a: string[]) => sh(root, [process.execPath, HS, "--root", root, ...a]);
    const noted = hs("note", "-m", "a thing");
    expect(noted.exitCode).toBe(2);
    expect(noted.stderr.toString()).toContain(`cannot write haystack's state at ${join(git, "haystack")}`);
    expect(noted.stderr.toString()).toContain("next: run this where that directory may be written");
    expect(hs("lane", "add", "z").stderr.toString()).toContain("git may not write to this repository");
    expect(hs("register", "--ids").stdout.toString().trim()).toBe("X-1");
  } finally {
    dirs.forEach((d) => chmodSync(d, 0o755));
  }
});
