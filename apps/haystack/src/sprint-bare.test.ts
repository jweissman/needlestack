import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");

test("NS-498: hs sprint and hs streams with no streams print one line and exit 0; sprint plan and a stream by name exit 2", () => {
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
    for (const words of [["streams"], ["sprint", "streams"]]) {
      const none = run(...words);
      expect([none.exitCode, none.stdout.toString()]).toEqual([0, 'STREAMS  none declared: add [stream.NAME] where = "capability in (…)" to .haystack\n']);
    }
    expect(JSON.parse(run("streams", "--json").stdout.toString()).streams).toEqual([]);
    expect(run("streams", "harbour").exitCode).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
