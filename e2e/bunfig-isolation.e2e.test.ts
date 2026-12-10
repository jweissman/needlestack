// NS-466: hs runs with its own configuration wherever it is called from. Bun reads bunfig.toml from the current directory,
// so a repository whose bunfig.toml preloads a file that throws (kyrie's did not find its data) broke `hs` run inside it.
// bin/hs, bin/haystack and bin/needle, run as programs, re-run themselves with needlestack's bunfig; the compiled binary
// is built with bunfig autoload off. (`bun bin/hs`, bun given the file, has loaded the preload before the file is read:
// say --root from outside, or run bin/hs itself.)

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../scripts/build-hs.ts";
import { assertUnderTmp } from "../test/safe-git.ts";

const dir = mkdtempSync(join(tmpdir(), "hs-bunfig-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const BIN = join(import.meta.dir, "..", "bin");

const repo = join(dir, "other-repo");
mkdirSync(repo);
assertUnderTmp(repo);
writeFileSync(join(repo, "bunfig.toml"), 'preload = ["./boom.ts"]\n');
writeFileSync(join(repo, "boom.ts"), 'throw new Error("BOOM: the repository preload ran");\n');
Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: repo });

const at = (argv: string[]) => {
  const r = Bun.spawnSync(argv, { cwd: repo, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

test("bin/hs and bin/haystack run from inside a repository whose bunfig.toml preload throws, and still read that repository", () => {
  for (const name of ["hs", "haystack"]) {
    const r = at([join(BIN, name), "stats"]);
    expect(r.err).not.toContain("BOOM");
    expect(r.code).toBe(0);
    expect(r.out).toContain("other-repo"); // it found the repository from the cwd
  }
});

test("through a symlink (an installed command), too", () => {
  const link = join(dir, "hs-link");
  symlinkSync(join(BIN, "hs"), link);
  const r = at([link, "stats"]);
  expect(r.err).not.toContain("BOOM");
  expect(r.code).toBe(0);
});

test("the compiled binary does not load the repository's bunfig.toml either", async () => {
  const hs = await compile(join(dir, "dist"));
  const r = at([hs, "stats"]);
  expect(r.err).not.toContain("BOOM");
  expect(r.code).toBe(0);
}, 60_000);
