// The project page's plan panel reads the review queue from /api/orient and acts on it over HTTP.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import type { NeedleConfig, Receipt } from "../../../packages/protocol/src/index.ts";
import type { Coordinator } from "./coordinator.ts";
import { serve } from "./server.ts";
import { Store } from "./store.ts";

const root = mkdtempSync(`${tmpdir()}/needle-serve-`);
const store = new Store(":memory:");
const c: Coordinator = { root, config: { repository: { id: "t/p" } } satisfies NeedleConfig, store };
const server = await serve(c, { port: 0, schedules: false });
afterAll(() => (server.stop(true), store.close(), rmSync(root, { recursive: true, force: true })));

const call = (path: string, body?: unknown) =>
  fetch(new URL(path, server.url), body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function agentJobWithPatch(subject: string) {
  const job = store.createJob({ goal: `work on ${subject}`, kind: "agent", origin: "test", subject, status: "running", agentProfile: "agent:claude" });
  const now = new Date().toISOString();
  const receipt: Receipt = {
    type: "receipt", run: `run-${job.id}`, status: "passed", capability: { name: "agent:claude", version: "v", source: "test" },
    revision: "abc123", runner: "test", started_at: now, finished_at: now, origin: "agent",
    outputs: { patch: "diff --git a/x b/x\n", stat: " x | 1 +\n 1 file changed", files: 1, gates: [{ name: "verify", status: "passed" }], summary: "did it" },
  };
  store.recordReceipt(receipt, job.id);
  store.updateJob(job.id, { status: "done" });
  return job.id;
}

test("review queue: patch shows the diff, reject needs a reason and takes the job off the queue", async () => {
  const id = agentJobWithPatch("NS-1");
  const orientation = await (await call("/api/orient")).json();
  expect(orientation.review).toEqual([{ job: id, subject: "NS-1", stat: "1 file changed" }]);

  const patch = await (await call(`/api/jobs/${id}/patch`)).json();
  expect(patch).toMatchObject({ patch: "diff --git a/x b/x\n", files: 1, summary: "did it", gates: [{ name: "verify", status: "passed" }] });
  expect((await call("/api/jobs/9999/patch")).status).toBe(404);

  expect((await call(`/api/jobs/${id}/reject`, {})).status).toBe(400);
  expect((await call(`/api/jobs/${id}/reject`, { reason: "wrong approach" })).status).toBe(200);
  expect((await (await call("/api/orient")).json()).review).toEqual([]);
  expect(store.job(id)!.summary).toBe("rejected by web: wrong approach");
});

test("reject refuses a job with no agent result", async () => {
  const job = store.createJob({ goal: "nothing yet", kind: "agent", origin: "test", status: "queued", agentProfile: "agent:claude" });
  expect((await call(`/api/jobs/${job.id}/reject`, { reason: "no" })).status).toBe(409);
});
