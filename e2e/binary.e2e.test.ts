// NS-292: hs as one binary. A repository without Bun installs it and pins it; the binary says what it was built
// from, and runs the gate in a repository with no JavaScript in it.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, stamp } from "../scripts/build-hs.ts";

const dir = mkdtempSync(join(tmpdir(), "hs-binary-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the compiled hs prints the version and revision it was built from, and runs verify in a Python repository (NS-292)", async () => {
  const hs = await compile(join(dir, "dist"));
  const [version, revision] = stamp().split(" ");
  expect(Bun.spawnSync([hs, "--version"]).stdout.toString().trim()).toBe(`hs ${version} (${revision})`);

  const repo = join(dir, "py");
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: repo, stdout: "pipe", stderr: "pipe" });
  Bun.spawnSync(["mkdir", "-p", repo]);
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "app.py"), "print('hi')\n");
  writeFileSync(join(repo, "register.md"), "| id | what | kind | state |\n| --- | --- | --- | --- |\n| P-1 | a thing | defect | open |\n");
  writeFileSync(join(repo, ".haystack"), '[register]\nsources = ["register.md"]\n\n[pin.runs]\ndescription = "the app runs"\ncommand = "true"\ninputs = ["app.py"]\n');
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start");
  // No bun on the path: only git and the shell the pin needs.
  const r = Bun.spawnSync([hs, "verify", "--pure", "--json"], { cwd: repo, stdout: "pipe", stderr: "pipe", env: { PATH: "/usr/bin:/bin", HOME: dir } });
  expect(r.exitCode).toBe(0);
  const receipt = JSON.parse(r.stdout.toString().trim().split("\n").at(-1)!);
  expect(receipt.tool).toMatchObject({ name: "hs", version, revision });
}, 60_000);
