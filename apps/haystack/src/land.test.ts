import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./execute.ts";
import { land, landGate, renderLanding } from "./land.ts";
import { newLane } from "./lanes.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

function commit(cwd: string, file: string, text = `${file}\n`) {
  writeFileSync(join(cwd, file), text);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
}

// The landing gate here is one support task: the batch passes unless it contains bad.txt.
const CONFIG: HaystackConfig = {
  support: { test: { command: "test ! -f bad.txt", permissions: ["repository:read"] } },
  gate: { land: { requires: ["repo:test"] } },
};

function repo(config: HaystackConfig = CONFIG): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-")));
  sh(root, "init", "--quiet", "-b", "main");
  commit(root, "a.txt", "one\n");
  return { root, config, runner: "test", revision: "test" };
}

describe("hs land", () => {
  test("a clean batch of lanes is stacked, gated once and fast-forwarded onto trunk with a receipt", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "NS-1");
    const b = await newLane(ctx.root, "NS-2", { cloneUnderMb: 0 });
    commit(a.path, "b.txt");
    commit(b.path, "c.txt");
    commit(ctx.root, "d.txt"); // trunk moved on: lanes are rebased, not merged

    const l = await land(ctx, ["NS-1", "NS-2"]);
    expect(l.status).toBe("landed");
    expect(l.gate?.passed).toBe(true);
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "stacked"]);
    expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("c.txt\nb.txt\nd.txt\na.txt");
    expect(sh(ctx.root, "rev-list", "--merges", "--count", "main")).toBe("0");
    expect(sh(ctx.root, "status", "--porcelain")).toBe("");
    expect(await Bun.file(l.receipt).json()).toMatchObject({ status: "landed", head: l.head });
    expect(sh(ctx.root, "worktree", "list")).not.toContain("integration");
  });

  test("a failing gate is bisected to the culprit and the rest lands; a conflicting lane is set aside", async () => {
    const ctx = repo();
    for (const [branch, file, text] of [["good", "b.txt", "b\n"], ["clash", "a.txt", "two\n"], ["bad", "bad.txt", "x\n"], ["later", "c.txt", "c\n"]] as const) {
      sh(ctx.root, "checkout", "--quiet", "-b", branch, "main");
      commit(ctx.root, file, text);
    }
    sh(ctx.root, "checkout", "--quiet", "main");
    commit(ctx.root, "a.txt", "three\n");
    const before = sh(ctx.root, "rev-parse", "main");

    const dry = await land(ctx, ["good", "bad"], { dryRun: true });
    expect(dry.status).toBe("dry-run");
    expect(dry.changes.map((c) => c.status)).toEqual(["stacked", "culprit"]);
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);

    const l = await land(ctx, ["good", "clash", "bad", "later"]);
    expect(l.status).toBe("landed");
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "conflict", "culprit", "stacked"]);
    expect(l.changes[2]?.detail).toContain("fails gate land");
    expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("c.txt\nb.txt\na.txt\na.txt");
    expect(await Bun.file(l.receipt).json()).toMatchObject({ status: "landed", head: l.head, gate: { passed: true } });
    expect(renderLanding(l)).toContain("culprit   bad");

    const alone = await land(ctx, ["bad"]);
    expect(alone.status).toBe("gate-failed");
    expect(alone.changes[0]?.status).toBe("culprit");
    expect(alone.gateRuns).toBe(1);
    expect(sh(ctx.root, "rev-parse", "main")).toBe(l.head);
  });

  test("bisect finds every culprit in a batch and lands exactly the set it last gated", async () => {
    const ctx = repo({ ...CONFIG, support: { test: { command: "! ls | grep -q bad", permissions: ["repository:read"] } } });
    const names = ["ok1", "bad1", "ok2", "ok3", "bad2"];
    for (const n of names) {
      sh(ctx.root, "checkout", "--quiet", "-b", n, "main");
      commit(ctx.root, `${n}.txt`);
    }
    sh(ctx.root, "checkout", "--quiet", "main");

    const l = await land(ctx, names);
    expect(l.status).toBe("landed");
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "culprit", "stacked", "stacked", "culprit"]);
    expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("ok3.txt\nok2.txt\nok1.txt\na.txt");
    expect(l.gateRuns).toBeGreaterThan(1);
  });

  test("the landing commit closes the landed lanes' register items, not the culprit's, and not on a dry run", async () => {
    const ctx = repo({ ...CONFIG, register: { sources: ["register.md"] } });
    commit(ctx.root, "register.md", "| id | what | state |\n|---|---|---|\n| NS-1 | one | open |\n| NS-2 | two | open |\n| NS-3 | three | active |\n");
    for (const [id, file] of [["NS-1", "b.txt"], ["NS-2", "bad.txt"], ["NS-3", "c.txt"]] as const) commit((await newLane(ctx.root, id)).path, file);

    const dry = await land(ctx, ["NS-1"], { dryRun: true });
    expect(dry.closed).toEqual([]);
    const l = await land(ctx, ["NS-1", "NS-2", "NS-3"]);
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "culprit", "stacked"]);
    expect(l.closed).toEqual(["NS-1", "NS-3"]);
    expect(renderLanding(l)).toContain("closed: NS-1 NS-3");
    expect(sh(ctx.root, "log", "-1", "--format=%s", "main")).toBe("Land NS-1 NS-3: close their register items");
    const register = sh(ctx.root, "show", "main:register.md");
    expect(register).toContain("| NS-1 | one | closed |");
    expect(register).toContain("| NS-2 | two | open |");
    expect(register).toContain("| NS-3 | three | closed |");
    expect(sh(ctx.root, "status", "--porcelain")).toBe("");
  });

  test("squash and merge strategies; an unknown name is refused", async () => {
    const ctx = repo();
    sh(ctx.root, "checkout", "--quiet", "-b", "x", "main");
    commit(ctx.root, "b.txt");
    commit(ctx.root, "c.txt");
    sh(ctx.root, "checkout", "--quiet", "-b", "y", "main");
    commit(ctx.root, "d.txt");
    sh(ctx.root, "checkout", "--quiet", "main");

    expect((await land(ctx, ["x"], { strategy: "squash" })).status).toBe("landed");
    expect(sh(ctx.root, "log", "-1", "--format=%s", "main")).toBe("Land x");
    expect(sh(ctx.root, "rev-list", "--count", "main")).toBe("2");
    expect((await land(ctx, ["y"], { strategy: "merge" })).status).toBe("landed");
    expect(sh(ctx.root, "rev-list", "--merges", "--count", "main")).toBe("1");
    await expect(land(ctx, ["nope"])).rejects.toThrow("neither a lane");
    await expect(land(ctx, ["y"], { strategy: "octopus" })).rejects.toThrow("unknown strategy");
  });

  test("the default landing gate is verify plus repo:test; offload appends its support task", () => {
    expect(landGate({ support: { test: { command: "bun test" } } }).gate.requires).toEqual(["lint", "pins", "ratchets", "boundaries", "repo:test"]);
    expect(landGate({ ...CONFIG, land: { offload: "ci" } }).gate.requires).toEqual(["repo:test", "repo:ci"]);
  });
});
