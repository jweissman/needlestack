import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");

test("NS-498: bare hs sprint with no streams prints one line and exits 0; sprint plan still exits 2", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-sprint-bare-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
    writeFileSync(join(root, "r.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n");
    const run = (...a: string[]) => Bun.spawnSync(["bun", BIN, "--root", root, ...a], { cwd: root, env: { ...process.env, NO_COLOR: "1" } });
    const bare = run("sprint");
    expect(bare.exitCode).toBe(0);
    expect(bare.stdout.toString().trim().split("\n")).toEqual(['no sprints yet: add [stream.NAME] where = "capability in (…)" to .haystack']);
    expect(run("sprint", "plan").exitCode).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
