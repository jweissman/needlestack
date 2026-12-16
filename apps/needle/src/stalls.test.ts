// NS-175: a job with no progress past the declared limit is stopped and handed to a person, not left running.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import type { Receipt } from "../../../packages/protocol/src/index.ts";
import type { NeedleConfig } from "./config.ts";
import type { Coordinator } from "./coordinator.ts";
import { runnerToken, serve } from "./server.ts";
import { stalled, sweepStalls } from "./stalls.ts";
import { Store } from "./store.ts";

const root = mkdtempSync(`${tmpdir()}/needle-stall-`);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a stalled job is stopped and handed to a person; its runner is told to stop, and a late receipt does not undo it (NS-175)", async () => {
  const store = new Store(":memory:");
  const c: Coordinator = { root, config: { repository: { id: "t/p" }, space_needle: { stall_minutes: 45 } } satisfies NeedleConfig, store };
  const server = await serve(c, { port: 0, schedules: false, tickMs: 3_600_000 });
  try {
    const job = store.createJob({ goal: "fix it", kind: "agent", pilot: "codex", origin: "test", status: "running", agentProfile: "agent:codex" });
    const later = (min: number) => new Date(Date.now() + min * 60_000);
    // Within the limit, nothing happens.
    expect(stalled(c, later(30))).toEqual([]);
    expect(sweepStalls(c, later(30))).toEqual([]);
    // Past it, the job is a person's, in words.
    const [swept] = sweepStalls(c, later(240));
    expect(swept!.id).toBe(job.id);
    expect(swept!.status).toBe("needs-decision");
    expect(swept!.summary).toStartWith("stalled: no progress for 240 min (the limit is 45); stopped and handed to you.");
    expect(sweepStalls(c, later(300))).toEqual([]); // once

    const runner = { authorization: `Bearer ${await runnerToken(root)}`, "content-type": "application/json" };
    const events = await fetch(new URL("/api/runner/events", server.url), { method: "POST", headers: runner, body: JSON.stringify({ job: job.id, events: [] }) });
    expect((await events.json()).cancelled).toBe(true);
    const now = new Date().toISOString();
    const receipt: Receipt = { type: "receipt", run: "r", status: "cancelled", capability: { name: "agent:codex", version: "v", source: "t" }, revision: "abc", runner: "r1", started_at: now, finished_at: now, origin: "requested", outputs: { files: 0 } };
    await fetch(new URL("/api/runner/receipt", server.url), { method: "POST", headers: runner, body: JSON.stringify({ job: job.id, receipt }) });
    expect(store.job(job.id)!.status).toBe("needs-decision");
    expect(store.job(job.id)!.summary).toStartWith("stalled:");
  } finally {
    server.stop(true);
    store.close();
  }
});
