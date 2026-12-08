import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archived } from "./version.ts";

const home = join(import.meta.dir, "../../..");
const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", ...a], { cwd, stdout: "pipe", stderr: "pipe" }).stdout.toString().trim();

test("a source archive names the commit it was cut from; a checkout leaves it to git (issue #4)", () => {
  const repo = mkdtempSync(join(tmpdir(), "hs-archive-"));
  mkdirSync(join(repo, "apps/haystack"), { recursive: true });
  // The same placeholder and attribute this repository ships.
  writeFileSync(join(repo, "apps/haystack/REVISION"), readFileSync(join(home, "apps/haystack/REVISION")));
  writeFileSync(join(repo, ".gitattributes"), readFileSync(join(home, ".gitattributes")));
  git(repo, "init", "-q");
  git(repo, "add", ".");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "one");
  expect(archived(repo)).toBeUndefined(); // a checkout: the placeholder stays

  const out = mkdtempSync(join(tmpdir(), "hs-archive-out-"));
  const tar = Bun.spawnSync(["git", "archive", "--format=tar", "HEAD"], { cwd: repo, stdout: "pipe" }).stdout;
  writeFileSync(join(out, "a.tar"), tar);
  Bun.spawnSync(["tar", "-xf", "a.tar"], { cwd: out });
  expect(archived(out)).toBe(git(repo, "rev-parse", "--short=7", "HEAD"));
});

test("the release documents name the version package.json carries (issue #4)", () => {
  const { version } = require("../../../package.json") as { version: string };
  for (const doc of ["docs/release.md", "docs/haystack/provider-gate.md"]) {
    const text = readFileSync(join(home, doc), "utf8");
    expect(text).toContain(`needlestack#v${version}`);
    expect(text).toContain(`hs ${version} (`);
  }
});
