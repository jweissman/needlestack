import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measureRatchets, shell } from "./execute.ts";

const root = mkdtempSync(join(tmpdir(), "hs-shell-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a child left running does not hold the command open: its process group is killed when the shell exits", async () => {
  const t = Date.now();
  // The background sleep inherits stdout, as a server left by e2e tests held `bun test | grep` (NS-173).
  const r = await shell("sleep 30 & echo 3", root, {});
  expect(Date.now() - t).toBeLessThan(10_000);
  expect(r.exitCode).toBe(0);
  expect(r.stdout.trim()).toBe("3");
  expect(r.timedOut).toBeUndefined();
});

test("a command that never finishes is killed, with its whole pipeline, at its timeout", async () => {
  const t = Date.now();
  const r = await shell("echo 7; sleep 30 | cat", root, {}, undefined, undefined, 0.5);
  expect(Date.now() - t).toBeLessThan(10_000);
  expect(r.timedOut).toBe("timed out after 0.5s");
  expect(r.tail.at(-1)).toBe("timed out after 0.5s");
});

test("a ratchet that times out is an error, not a reading of what it printed so far", async () => {
  const ctx = {
    root,
    runner: "test",
    revision: "worktree",
    fresh: true,
    config: { ratchet: { slow: { command: "echo 7; sleep 30", timeout: 0.5 } } },
  };
  const [r] = await measureRatchets(ctx);
  expect(r?.status).toBe("error");
  expect(r?.detail).toBe("timed out after 0.5s");
});

test("Ctrl-C on haystack reaches the command it is running: nothing keeps going in the background", async () => {
  const marker = join(root, "still-running");
  const script = `import { shell } from ${JSON.stringify(join(import.meta.dir, "execute.ts"))}; await shell(${JSON.stringify(`sleep 2 && touch ${marker}`)}, ${JSON.stringify(root)}, {});`;
  const child = Bun.spawn([process.execPath, "-e", script], { stdout: "ignore", stderr: "ignore" });
  await Bun.sleep(500);
  child.kill("SIGINT");
  expect(await child.exited).not.toBe(0);
  await Bun.sleep(2500);
  expect(existsSync(marker)).toBe(false);
});
