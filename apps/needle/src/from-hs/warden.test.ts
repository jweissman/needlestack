import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../../packages/protocol/src/index.ts";
import type { RunContext } from "../../../haystack/src/execute.ts";
import { land } from "../../../haystack/src/land.ts";
import { COMMANDS } from "../../../haystack/src/commands/index.ts";
import { newLane } from "../../../haystack/src/lanes.ts";
import { MOVED } from "./commands.ts";
import { round } from "./warden.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}

function commit(cwd: string, file: string, text = `${file}\n`) {
  writeFileSync(join(cwd, file), text);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
}

const CONFIG: HaystackConfig = {
  support: { test: { command: "test ! -f bad.txt", permissions: ["repository:read"] } },
  gate: { land: { requires: ["repo:test"] }, verify: { requires: ["repo:test"] } },
  register: { sources: ["register.md"] },
};

function repo(): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-warden-")));
  sh(root, "init", "--quiet", "-b", "main");
  commit(root, "a.txt", "one\n");
  commit(root, "register.md", "| id | what | state |\n|---|---|---|\n");
  return { root, config: CONFIG, runner: "test", revision: "test" };
}

const landSteps = async (ctx: RunContext) => (await round(ctx)).steps.filter((s) => s.argv[0] === "land").map((s) => s.argv[1]);

// NS-258: a landed lane is done, so the warden proposes landing only what is ahead of trunk.
test("the warden proposes landing the lanes that carry work, and stops once they have landed or while none is ahead", async () => {
  const ctx = repo();
  const a = await newLane(ctx.root, "L-1");
  const b = await newLane(ctx.root, "L-2", { cloneUnderMb: 0 });
  commit(a.path, "b.txt");
  commit(b.path, "c.txt");
  expect(await landSteps(ctx)).toEqual(["L-1", "L-2"]);
  expect((await land(ctx, ["L-1", "L-2"])).status).toBe("landed");
  expect(await landSteps(ctx)).toEqual([]);
  commit(a.path, "more.txt");
  expect(await landSteps(ctx)).toEqual(["L-1"]);
});

// NS-295: what the warden proposes names only commands hs holds (or that moved with it).
test("the warden names only commands the registry holds", async () => {
  const words = [...(await Bun.file(join(import.meta.dir, "warden.ts")).text()).matchAll(/argv: \["([a-z]+)"/g)].map((m) => m[1]!);
  expect(words.length).toBeGreaterThan(3);
  for (const w of words) expect(COMMANDS.find(w) ?? MOVED.find((c) => c.name === w), w).toBeDefined();
});
