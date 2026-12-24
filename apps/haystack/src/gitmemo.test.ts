import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoUntilRun, prefetch, ranSomething, reads, statusJob, statusZ } from "./gitmemo.ts";

test("two parts of a command that ask git for its status at once share one answer, and one asked before something ran is not kept (NS-780)", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gitmemo-")));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    const asked = async (f: () => Promise<unknown>) => { const was = reads["git status"] ?? 0; await memoUntilRun(f); return (reads["git status"] ?? 0) - was; };
    expect(await asked(async () => {
      await Promise.all([prefetch(root, statusJob), prefetch(root, statusJob)]);
      await prefetch(root, statusJob);
      expect(statusZ(root)).toBe("");
    })).toBe(1);
    expect(await asked(async () => {
      const before = prefetch(root, statusJob);
      writeFileSync(join(root, "made.txt"), "x");
      ranSomething();
      await Promise.all([before, prefetch(root, statusJob)]);
      expect(statusZ(root)).toBe("?? made.txt\0");
    })).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
