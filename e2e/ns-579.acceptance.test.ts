import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

test("NS-579: the CI gate step rejects a failing suite above its ratchet floor and runs it once", async () => {
  const repo = resolve(import.meta.dir, "..");
  const workflow = await Bun.file(join(repo, ".github/workflows/haystack.yml")).text();
  const command = workflow.match(/^\s*- name: the land gate\s*\n[ \t]+run: (.+)$/m)?.[1];
  expect(command).toBeDefined();

  const config = await Bun.file(join(repo, ".haystack")).text();
  const gate = config.match(/^\[gate\.land\][\s\S]*?(?=^\[|(?![\s\S]))/m)?.[0] ?? "";
  const root = mkdtempSync(join(tmpdir(), "hs-ci-verify-"));
  try {
    mkdirSync(join(root, "bin"));
    symlinkSync(join(repo, "bin/hs"), join(root, "bin/hs"));
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd: root }).exitCode).toBe(0);
    await Bun.write(join(root, ".haystack"), `
[register]
sources = ["register.md"]

[support.test]
command = "bun test suite.test.ts"

[ratchet.tests_haystack]
from = "repo:test"
pattern = '^\\s*(\\d+) pass'
baseline = "tests-baseline.json"
compare = "nondecreasing"

[support.check]
command = "true"

[support.parity]
command = "true"

${gate}
`);
    await Bun.write(join(root, "register.md"), "| id | what | state | kind | pri |\n| --- | --- | --- | --- | --- |\n| NS-1 | example | open | defect | P2 |\n");
    await Bun.write(join(root, "tests-baseline.json"), '{"value":1}\n');
    await Bun.write(join(root, "suite.test.ts"), `
import { expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
appendFileSync("invocations", "test\\n");
test("passes and reaches the floor", () => {});
test("breaks the suite", () => expect(1).toBe(2));
`);
    const run = Bun.spawnSync(["sh", "-c", command!], { cwd: root, stdout: "pipe", stderr: "pipe" });
    expect(await Bun.file(join(root, "invocations")).text()).toBe("test\n");
    expect(run.exitCode).toBe(1);
    expect(run.stdout.toString() + run.stderr.toString()).toContain("repo:test");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
