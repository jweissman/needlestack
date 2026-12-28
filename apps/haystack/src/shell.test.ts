import type { RunContext } from "./run-context.ts";
import { collecting } from "./observation.ts";
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drifted } from "./ratchet-verdict.ts";
import { measureRatchets } from "./ratchets.ts";
import { outcomeOf, shell } from "./shell.ts";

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
  const [r] = await measureRatchets(collecting<RunContext>(ctx));
  expect(r?.status).toBe("error");
  expect(r?.detail).toBe("timed out after 0.5s");
});

test("Ctrl-C on haystack reaches the command it is running: nothing keeps going in the background", async () => {
  const marker = join(root, "still-running");
  const script = `import { shell } from ${JSON.stringify(join(import.meta.dir, "shell.ts"))}; await shell(${JSON.stringify(`sleep 2 && touch ${marker}`)}, ${JSON.stringify(root)}, {});`;
  const child = Bun.spawn([process.execPath, "-e", script], { stdout: "ignore", stderr: "ignore" });
  await Bun.sleep(500);
  child.kill("SIGINT");
  expect(await child.exited).not.toBe(0);
  await Bun.sleep(2500);
  expect(existsSync(marker)).toBe(false);
});

test("a receipt tells a sandbox refusal and a signal from a failing test", async () => {
  expect((await shell("exit 0", root, {})).outcome).toBe("passed");
  expect((await shell("echo 1 failing; exit 1", root, {})).outcome).toBe("failed");
  const refused = await shell("echo 'Error: listen EPERM: operation not permitted 127.0.0.1'; exit 1", root, {});
  expect(refused.outcome).toBe("refused");
  expect(refused.tail.at(-1)).toBe("refused by the sandbox (operation not permitted), not a failing test");
  const killed = await shell("kill -TERM $$", root, {});
  expect(killed.outcome).toBe("signal");
  expect(killed.tail.at(-1)).toContain("not a failing test");
  expect(outcomeOf(1, [], "timed out after 1s")).toBe("timeout");
});

test("a ratchet gain not held is said: the gate guards less than it seems (NS-290)", () => {
  const r = (name: string, baseline: number, reading: number, compare = "nondecreasing") => ({ name, compare, baseline, reading, status: "improved" as const });
  expect(drifted([r("tests", 149, 352), r("lint", 10, 9, "nonincreasing"), r("todos", 0, 0)])).toEqual([
    "ratchet tests is at 352 but holds only 149: that gain could be lost unnoticed; hs ratchets --update holds it",
  ]);
  // Held, regressed or small gains are not drift.
  expect(drifted([{ ...r("tests", 350, 352) }, { ...r("x", 1, 9), status: "held" as const }])).toEqual([]);
});

test("stopping a run ends what it started, in whatever process groups: a test worker's own child does not outlive the suite (NS-671)", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-tree-")));
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  // A child in a group of its own, as bun's parallel workers are, with a child that would sleep for a minute.
  writeFileSync(join(root, "run.ts"), `const p = Bun.spawn([process.execPath, "worker.ts"], { detached: true, stdin: "ignore", stdout: "inherit", stderr: "inherit" });\nawait p.exited;\n`);
  writeFileSync(join(root, "worker.ts"), `const s = Bun.spawn(["sleep", "60"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });\nawait Bun.write("pids", process.pid + " " + s.pid);\nawait s.exited;\n`);
  writeFileSync(join(root, ".haystack"), `[support.t]\ncommand = ${JSON.stringify([process.execPath, "run.ts"])}\npermissions = ["repository:read"]\ntimeout = 60\n`);
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  for (const how of ["SIGTERM", "timeout"] as const) {
    if (how === "timeout") writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8").replace("timeout = 60", "timeout = 2"));
    rmSync(join(root, "pids"), { force: true });
    const hs = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "support", "t"], { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    while (!existsSync(join(root, "pids")) && hs.exitCode === null) await Bun.sleep(20);
    await Bun.sleep(100);
    const pids = readFileSync(join(root, "pids"), "utf8").split(" ").map(Number);
    expect(pids.every(alive)).toBe(true);
    if (how === "SIGTERM") hs.kill("SIGTERM");
    await hs.exited;
    for (let i = 0; i < 50 && pids.some(alive); i++) await Bun.sleep(20);
    expect(pids.filter(alive)).toEqual([]);
  }
  rmSync(root, { recursive: true, force: true });
}, 20_000);
