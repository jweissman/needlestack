// NS-312: a long-running server keeps the code it started with, so once its source changes it stops judging.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { NeedleConfig } from "../../../packages/protocol/src/index.ts";
import { bindSource, sourceIdentity } from "../../../packages/protocol/src/source.ts";
import type { Coordinator } from "./coordinator.ts";
import { serve } from "./server.ts";
import { Store } from "./store.ts";

const root = mkdtempSync(`${tmpdir()}/needle-stale-`);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a server whose source changed refuses writes and schedule ticks, and asks once to be restarted (NS-312)", async () => {
  const store = new Store(":memory:");
  const c: Coordinator = { root, config: { repository: { id: "t/p" } } satisfies NeedleConfig, store };
  let code = "abc1234:one";
  const said: string[] = [];
  const server = await serve(c, { port: 0, schedules: false, source: () => code, onStale: (why) => said.push(why) });
  try {
    const tick = () => fetch(new URL("/api/tick", server.url), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect((await tick()).status).toBe(200);
    code = "def5678:two";
    const refused = await tick();
    expect(refused.status).toBe(503);
    expect((await refused.json()).error).toContain("will not judge with mixed code");
    expect((await tick()).status).toBe(503);
    // Reading is still allowed: the page can say what happened.
    expect((await fetch(new URL("/api/orient", server.url))).status).toBe(200);
    expect(said).toEqual(["needle's code changed since it started (abc1234:one → def5678:two); it will not judge with mixed code"]);
  } finally {
    server.stop(true);
    store.close();
  }
});

test("source identity moves when a tracked source file changes, not otherwise (NS-312)", () => {
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root, stdout: "ignore", stderr: "ignore" });
  git("init", "-q");
  writeFileSync(`${root}/package.json`, "{}");
  Bun.spawnSync(["mkdir", "-p", `${root}/apps/x`]);
  writeFileSync(`${root}/apps/x/a.ts`, "export const a = 1;\n");
  writeFileSync(`${root}/notes.md`, "hello\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "one");
  const bound = bindSource(() => sourceIdentity(root));
  expect(bound.changed()).toBeUndefined();
  writeFileSync(`${root}/notes.md`, "not code\n");
  expect(bound.changed()).toBeUndefined();
  writeFileSync(`${root}/apps/x/a.ts`, "export const a = 2;\n");
  utimesSync(`${root}/apps/x/a.ts`, new Date(), new Date(Date.now() + 5000));
  expect(bound.changed()).toBeDefined();
});
