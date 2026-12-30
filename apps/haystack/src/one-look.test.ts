import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeGit } from "../../../test/safe-git.ts";
import { asked } from "./asking.ts";
import { context } from "./commands/kit.ts";
import { memoScope, memoUntilRun, ranSomething, reads } from "./gitmemo.ts";
import { lookup } from "./proofs.ts";

const HS = new URL("../../../bin/hs", import.meta.url).pathname;
const SPY = new URL("./git-spy.preload.ts", import.meta.url).pathname;

/** A repository with an edit not committed: something for hs repo at-stake to trace. */
function changed(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "one-look-")));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
  writeFileSync(join(root, "register.md"), "# Register\n\n| ID | What | State |\n| --- | --- | --- |\n| T-1 | A thing | open |\n");
  writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
  safeGit(root, "init", "-q", "-b", "main");
  safeGit(root, "add", "-A");
  safeGit(root, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "start");
  writeFileSync(join(root, "src", "a.ts"), "export const a = 2;\n");
  return root;
}

test("hs repo and hs repo at-stake ask git each thing once", () => {
  const root = changed();
  const log = join(root, ".git", "spied");
  try {
    for (const words of [["repo"], ["repo", "at-stake"]]) {
      writeFileSync(log, "");
      const r = Bun.spawnSync([process.execPath, "--preload", SPY, HS, "--root", root, ...words], { cwd: root, env: { ...process.env, HS_SPY_OUT: log }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      expect(r.stderr.toString()).toBe("");
      expect(r.exitCode).toBe(0);
      const ran = readFileSync(log, "utf8").split("\n").filter(Boolean);
      for (const once of ["status", "ls-files"]) expect({ words, once, times: ran.filter((l) => l.startsWith(`${once} `)).length }).toEqual({ words, once, times: 1 });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a command that reads the specs twice judges them once", async () => {
  const root = changed();
  try {
    const ctx = await context(root);
    const before = reads["specs judged"] ?? 0;
    await memoScope(async () => {
      for (let k = 0; k < 2; k++) await asked(ctx, "select count(*) from spec");
    });
    expect(reads["specs judged"]! - before).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("how a promise's test ended is judged by the look a question took before it, until something runs (NS-1043)", async () => {
  const root = changed();
  try {
    const ctx = await context(root);
    const looks = () => reads["recorded world looked at"] ?? 0;
    const before = looks();
    await memoUntilRun(async () => {
      await asked(ctx, "select count(*) from spec");
      await lookup(root, undefined, [], true);
      expect(looks() - before).toBe(1);
      await lookup(root); // one who does not say that nothing ran looks for itself
      expect(looks() - before).toBe(2);
      ranSomething();
      await lookup(root, undefined, [], true);
      expect(looks() - before).toBe(3);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
