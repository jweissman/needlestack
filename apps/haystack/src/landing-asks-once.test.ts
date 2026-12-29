// NS-984: a landing asks git each thing that cannot change once, and lands each lane as it was when the landing began.
import { expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { land } from "./land.ts";
import { newLane, readLanes } from "./lanes.ts";
import type { RunContext } from "./run-context.ts";

setDefaultTimeout(60_000);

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

function repo(command: string): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-once-")));
  sh(root, "init", "--quiet", "-b", "main");
  commit(root, "a.txt");
  const config: HaystackConfig = { support: { test: { command, permissions: ["repository:read"] } }, gate: { land: { requires: ["repo:test"] } } };
  return { root, config, runner: "test", revision: "test" };
}

test("a landing of two lanes starts few git processes, and asks nothing about its commits twice", async () => {
  const ctx = repo("true");
  for (const id of ["NS-1", "NS-2"]) commit((await newLane(ctx.root, id, { cloneUnderMb: 0 })).path, `${id}.txt`);
  commit(ctx.root, "d.txt"); // trunk moved on, so where each lane left it is asked for too
  const spy = spyOn(Bun, "spawnSync");
  const landing = await land(ctx, ["NS-1", "NS-2"]);
  const asked = spy.mock.calls.map((call) => call as unknown as [unknown, { cwd?: string }?]).flatMap(([cmd, o]) => (Array.isArray(cmd) && cmd[0] === "git" ? [`${o?.cwd}: ${cmd.slice(1).join(" ")}`] : []));
  spy.mockRestore();
  expect(landing.status).toBe("landed");
  expect(asked.length).toBeGreaterThan(10); // the spy sees them
  expect(asked.length).toBeLessThanOrEqual(42);
  const again = (word: string) => asked.filter((a, i) => a.includes(`: ${word} `) && asked.indexOf(a) !== i);
  for (const word of ["merge-base", "log", "diff", "cherry", "rev-list"]) expect(again(word)).toEqual([]);
});

test("a commit made on a lane while the gate runs does not land with it, and the lane still has it to land", async () => {
  const ctx = repo("true");
  const a = await newLane(ctx.root, "NS-1", { cloneUnderMb: 0 });
  const b = await newLane(ctx.root, "NS-2", { cloneUnderMb: 0 });
  commit(a.path, "b.txt");
  commit(b.path, "bad.txt");
  // Whoever works in NS-1 commits during the first gate; NS-2 fails it, so NS-1 is stacked again alone.
  const late = `test -f ${a.path}/late.txt || (cd ${a.path} && echo late > late.txt && git add . && git commit --quiet -m late)`;
  ctx.config = { ...ctx.config, support: { test: { command: `${late}; test ! -f bad.txt`, permissions: ["repository:read"] } } };
  const tip = sh(a.path, "rev-parse", "HEAD");
  const landing = await land(ctx, ["NS-1", "NS-2"]);
  expect(landing.status).toBe("landed");
  expect(landing.changes.map((c) => c.status)).toEqual(["stacked", "culprit"]);
  expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("b.txt\na.txt");
  expect((await readLanes(ctx.root)).find((l) => l.id === "NS-1")?.landed?.tip).toBe(tip);
  ctx.config = repo("true").config;
  expect((await land(ctx, ["NS-1"])).status).toBe("landed");
  expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("late\nb.txt\na.txt");
});
