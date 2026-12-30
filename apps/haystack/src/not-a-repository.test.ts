// A folder with neither .git nor .haystack is not a repository, and what lies beneath it may be several (NS-829).

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-nowhere-")));
const hs = (cwd: string, ...words: string[]) => {
  const p = Bun.spawnSync([process.execPath, BIN, ...words], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};

beforeAll(() => {
  for (const house of ["one", "two"]) {
    mkdirSync(join(root, house, "docs"), { recursive: true });
    writeFileSync(join(root, house, "docs/register.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| D-1 | the lamp flickers | defect | open | P0 |\n");
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: join(root, house) });
  }
  mkdirSync(join(root, "one/src"));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("what reads a repository refuses a folder that is none, says what to do, and writes nothing there", () => {
  for (const words of [["stats"], ["register"], ["next"], ["verify"], ["repo"], ["note", "-m", "x"], ["facts"]]) {
    const r = hs(root, ...words);
    expect({ words, code: r.code, out: r.out }).toEqual({ words, code: 2, out: "" });
    expect(r.err).toContain(`${root} is not a repository`);
    expect(r.err).toContain("git init");
  }
  expect(readdirSync(root).sort()).toEqual(["one", "two"]);
});

test("a repository with no .haystack is read, also from a folder within it; hs, help and init answer anywhere", () => {
  expect(hs(join(root, "one"), "stats").out).toContain("1 open");
  expect(hs(join(root, "one/src"), "stats").out).toContain("1 open");
  for (const words of [[], ["help"], ["init"], ["help", "ideas"], ["--version"]]) expect({ words, code: hs(root, ...words).code }).toEqual({ words, code: 0 });
});
