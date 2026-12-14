import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./execute.ts";
import { land, renderLanding } from "./land.ts";
import { newLane } from "./lanes.ts";

// NS-557: the integration worktree is prepared as [land] (else [adopt]) link and setup say, once, before the gate.
for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

function commit(cwd: string, file: string) {
  writeFileSync(join(cwd, file), `${file}\n`);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
}

/** A repository whose gate needs deps/ready.txt, a git-ignored directory a fresh worktree lacks. */
function repo(extra: Partial<HaystackConfig>): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-prep-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".gitignore"), "deps/\nnode_modules\n");
  commit(root, "a.txt");
  mkdirSync(join(root, "deps"));
  writeFileSync(join(root, "deps", "ready.txt"), "ok\n");
  const config: HaystackConfig = {
    support: { test: { command: "test -f deps/ready.txt", permissions: ["repository:read"] } },
    gate: { land: { requires: ["repo:test"] } },
    ...extra,
  };
  return { root, config, runner: "test", revision: "test" };
}

describe("hs land prepares the integration worktree (NS-557)", () => {
  test("a gate that needs a linked directory fails without [land] link and passes with it", async () => {
    const without = repo({});
    commit((await newLane(without.root, "NS-1")).path, "b.txt");
    const failed = await land(without, ["NS-1"], { dryRun: true });
    expect(failed.status).toBe("gate-failed");
    expect(failed.prepare).toBeUndefined();

    const withLink = repo({ land: { link: ["deps"] } });
    commit((await newLane(withLink.root, "NS-1")).path, "b.txt");
    const l = await land(withLink, ["NS-1"]);
    expect(l.status).toBe("landed");
    expect(l.prepare?.ok).toBe(true);
    expect(l.prepare?.line).toBe("prepare: linked deps");
    expect(renderLanding(l)).toContain("prepare: linked deps");
    expect((await Bun.file(l.receipt).json()).prepare.line).toBe("prepare: linked deps");
  });

  test("setup runs once for a batch, even when the gate fails and bisects", async () => {
    const count = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-land-count-"))), "count");
    const ctx = repo({ land: { setup: `echo ran >> ${count} && mkdir -p deps && touch deps/ready.txt` } });
    ctx.config.support!.test!.command = "test -f deps/ready.txt && test ! -f bad.txt";
    const a = await newLane(ctx.root, "NS-1");
    const b = await newLane(ctx.root, "NS-2", { cloneUnderMb: 0 });
    commit(a.path, "b.txt");
    commit(b.path, "bad.txt");
    const l = await land(ctx, ["NS-1", "NS-2"]);
    expect(l.gateRuns).toBeGreaterThan(1);
    expect(l.changes.map((c) => c.status).sort()).toEqual(["culprit", "stacked"]);
    expect(readFileSync(count, "utf8")).toBe("ran\n");
    expect(l.prepare?.line).toMatch(/^prepare: setup \d+\.\ds$/);
  });

  test("a failing setup fails the landing as setup failed, with its output tail, and gates nothing", async () => {
    const ctx = repo({ land: { setup: "echo 'install exploded' >&2; exit 3" } });
    commit((await newLane(ctx.root, "NS-1")).path, "b.txt");
    const before = sh(ctx.root, "rev-parse", "main");
    const l = await land(ctx, ["NS-1"]);
    expect(l.status).toBe("setup-failed");
    expect(l.gate).toBeUndefined();
    expect(l.gateRuns).toBe(0);
    expect(l.failure).toContain("install exploded");
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);
    const text = renderLanding(l);
    expect(text).toContain("setup failed");
    expect(text).toContain("install exploded");
    expect(sh(ctx.root, "worktree", "list")).not.toContain("integration");
  });

  test("[adopt] link is the fallback when [land] sets neither, and [land] wins when it sets one", async () => {
    const ctx = repo({ adopt: { link: ["deps"] } });
    commit((await newLane(ctx.root, "NS-1")).path, "b.txt");
    const l = await land(ctx, ["NS-1"], { dryRun: true });
    expect(l.status).toBe("dry-run");
    expect(l.prepare?.line).toBe("prepare: linked deps");

    const own = repo({ adopt: { link: ["deps"] }, land: { setup: "true" } });
    commit((await newLane(own.root, "NS-1")).path, "b.txt");
    const m = await land(own, ["NS-1"], { dryRun: true });
    expect(m.status).toBe("gate-failed"); // [land] set setup, so [adopt]'s link was not used
  });

  test("a linked directory whose symlink resolves into the main checkout's tracked source is warned about once, naming it", async () => {
    const ctx = repo({ land: { link: ["node_modules"] } });
    mkdirSync(join(ctx.root, "packages", "lib"), { recursive: true });
    writeFileSync(join(ctx.root, "packages", "lib", "index.ts"), "export {};\n");
    sh(ctx.root, "add", ".");
    sh(ctx.root, "commit", "--quiet", "-m", "lib");
    mkdirSync(join(ctx.root, "node_modules", "@scope"), { recursive: true });
    symlinkSync(join(ctx.root, "packages", "lib"), join(ctx.root, "node_modules", "@scope", "lib"));
    ctx.config.support!.test!.command = "true";
    commit((await newLane(ctx.root, "NS-1")).path, "b.txt");
    const l = await land(ctx, ["NS-1"], { dryRun: true });
    expect(l.prepare?.line).toContain("node_modules/@scope/lib resolves into the main checkout (packages/lib)");
    expect(l.prepare?.line.match(/warning:/g)?.length).toBe(1);
  });
});
