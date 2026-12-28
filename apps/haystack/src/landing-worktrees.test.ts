import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { integrationDir, listLanes, newLane, pruneIntegration } from "./lanes.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe", stdin: "ignore" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

const toml = (cmd: string) => `[register]
sources = ["register.md"]
census = "ratchets/census.json"

[support.test]
command = "${cmd}"
permissions = ["repository:read"]

[gate.land]
requires = ["repo:test"]
`;

async function repo(cmd: string): Promise<RunContext> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-wt-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), toml(cmd));
  mkdirSync(join(root, "ratchets"));
  writeFileSync(join(root, "ratchets/census.json"), `{ "items": [] }\n`);
  writeFileSync(join(root, "register.md"), "# r\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  return { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
}

const leftovers = (root: string) => (existsSync(integrationDir(root)) ? readdirSync(integrationDir(root)) : []);

describe("NS-646: integration worktrees", () => {
  test("a landing that fails at the gate leaves no integration worktree", async () => {
    const ctx = await repo("false");
    const lane = await newLane(ctx.root, "NS-5");
    writeFileSync(join(lane.path, "x.txt"), "x\n");
    sh(lane.path, "add", ".");
    sh(lane.path, "commit", "--quiet", "-m", "x is two");
    expect((await land(ctx, ["NS-5"])).status).toBe("gate-failed");
    expect(leftovers(ctx.root)).toEqual([]);
    expect(sh(ctx.root, "worktree", "list", "--porcelain")).not.toContain("integration");
  });

  test("an orphan integration worktree is not a lane; prune removes it but not one a live landing holds", async () => {
    const ctx = await repo("true");
    const dir = integrationDir(ctx.root);
    mkdirSync(dir, { recursive: true });
    sh(ctx.root, "worktree", "add", "--quiet", "--detach", join(dir, "land-orphan"), "main");
    sh(ctx.root, "worktree", "add", "--quiet", "--detach", join(dir, "land-live"), "main");
    writeFileSync(join(dir, "land-live.pid"), String(process.pid));
    expect(await listLanes(ctx.root)).toEqual([]);
    expect(pruneIntegration(ctx.root)).toEqual(["land-orphan"]);
    expect(leftovers(ctx.root).sort()).toEqual(["land-live", "land-live.pid"]);
    expect(sh(ctx.root, "worktree", "list", "--porcelain")).not.toContain("land-orphan");
  });
});
