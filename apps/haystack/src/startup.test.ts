// NS-331: a process costs about 15 ms on macOS, so what a command starts before its work is its floor.

import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { synthetic } from "../../../scripts/scale.ts";

const root = synthetic(50, 2);
const bin = mkdtempSync(join(tmpdir(), "hs-startup-git-"));
afterAll(() => [root, bin].forEach((d) => rmSync(d, { recursive: true, force: true })));

/** The git calls one hs command makes, through a wrapper on PATH that logs them. */
function gitCalls(...args: string[]): string[] {
  const log = join(bin, "calls.log");
  rmSync(log, { force: true });
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> "${log}"\nexec "${Bun.which("git")!}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  expect(p.exitCode).toBe(0);
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
}

test("a command that reads the register starts no git process: nothing asks for a revision it does not use (NS-331)", () => {
  for (const c of [["capabilities", "profile"], ["register"], ["tidy"], ["kanban"], ["notes"]]) expect({ c, calls: gitCalls(...c) }).toEqual({ c, calls: [] });
  // register show reads the last recorded runs of the pins that would prove the item (NS-377); git's directory is read from .git (NS-521): no process.
  expect(gitCalls("register", "show", "S-7")).toEqual([]);
  // Local evidence lives in git's directory: found once, not once per reading.
  expect(gitCalls("measure", "--trend")).toEqual([]);
});

test("a second hs stats with nothing changed starts no git process and says the same (NS-521)", () => {
  const first = gitCalls("stats");
  expect(first.length).toBeGreaterThan(0); // the first one reads the repository
  const out = (...a: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, ...a], { cwd: root, stdout: "pipe", stderr: "pipe" }).stdout.toString();
  expect(gitCalls("stats")).toEqual([]);
  // ...and the second reads what the first kept: the same summary.
  expect(out("stats")).toBe(out("stats"));
});
