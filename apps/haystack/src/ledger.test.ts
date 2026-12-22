import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { haystackDir, localState, read, record } from "./ledger.ts";
import type { Receipt } from "../../../packages/protocol/src/index.ts";

// N0 of the Kyrie closure plan (PR #2): a linked worktree's .git is a pointer file, so every per-clone store resolves
// through git, and nothing tries to create a directory beneath that file.
test("every local store in a linked worktree lives in the worktree's real git dir", () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "hs-state-repo-")));
  const worktree = join(mkdtempSync(join(tmpdir(), "hs-state-wt-")), "wt");
  const git = (args: string[], cwd = repo) => Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  try {
    git(["init", "-q"]);
    writeFileSync(join(repo, "seed"), "one\n");
    git(["add", "seed"]);
    git(["commit", "-qm", "seed"]);
    expect(git(["worktree", "add", "-q", "--detach", worktree]).exitCode).toBe(0);
    expect(statSync(join(worktree, ".git")).isFile()).toBe(true);

    const dir = haystackDir(worktree)!;
    expect(dir.startsWith(join(repo, ".git", "worktrees"))).toBe(true);
    for (const p of [localState(worktree, "providers", "x.json"), localState(worktree, "judges")]) expect(p.startsWith(dir)).toBe(true);

    // a receipt, written and read back through the worktree
    record(worktree, { run: "r1", capability: { name: "verify" }, status: "passed", revision: "abc", runner: "local", finished_at: new Date().toISOString(), outputs: {} } as unknown as Receipt);
    expect(read(worktree).map((e) => e.run)).toEqual(["r1"]);
  } finally {
    git(["worktree", "remove", "--force", worktree]);
    rmSync(repo, { recursive: true, force: true });
  }
});

test("outside git there is no local state dir, and localState still names a path writers may skip", () => {
  const bare = mkdtempSync(join(tmpdir(), "hs-state-none-"));
  try {
    expect(haystackDir(bare)).toBeUndefined();
    expect(localState(bare, "x")).toBe(join(bare, ".git", "haystack", "x"));
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});

test("a receipt keeps a tally and the pins that did not hold, never one entry per pin (NS-406)", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-digest-")));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  const pins = Array.from({ length: 300 }, (_, n) => ({ name: `lamp/claim-${n}`, holds: n !== 7, detail: ["seen"] }));
  record(root, { run: "r", capability: { name: "pins" }, status: "failed", outputs: { pins } } as never);
  expect(read(root)[0]!.digest).toEqual({ pins: [{ name: "lamp/claim-7", holds: false }], pins_tally: { total: 300, held: 299 } });
});
