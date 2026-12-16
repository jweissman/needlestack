// The project page's plan panel reads the review queue from /api/orient and acts on it over HTTP.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import type { Receipt } from "../../../packages/protocol/src/index.ts";
import type { NeedleConfig } from "./config.ts";
import type { Coordinator } from "./coordinator.ts";
import { runnerToken, serve } from "./server.ts";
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

test("agent MCP over HTTP: a claim mints a job-scoped token with the profile's grant, dead once the receipt lands (NS-16)", async () => {
  const runner = { authorization: `Bearer ${await runnerToken(root)}`, "content-type": "application/json" };
  const job = store.createJob({ goal: "post a note", kind: "agent", pilot: "codex", origin: "test", status: "queued", agentProfile: "agent:codex" });
  const claim = await fetch(new URL("/api/runner/claim", server.url), { method: "POST", headers: runner, body: JSON.stringify({ runner: "r1", agents: ["codex"], grants: { codex: ["read", "message"] } }) });
  const { mcp, agent } = await claim.json();
  expect(mcp.url).toBe(`${server.url.href}mcp`);

  let n = 0;
  const rpc = (method: string, params: unknown = {}, token = mcp.token) =>
    fetch(mcp.url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });

  expect((await rpc("tools/list", {}, "wrong")).status).toBe(401);
  expect((await (await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "codex" } })).json()).result.serverInfo.name).toBe("needle");
  const notified = await fetch(mcp.url, { method: "POST", headers: { authorization: `Bearer ${mcp.token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
  expect(notified.status).toBe(202);
  const names = (await (await rpc("tools/list")).json()).result.tools.map((t: { name: string }) => t.name);
  expect(names).toContain("message_post");
  expect(names).not.toContain("dispatch_agent");
  const posted = await (await rpc("tools/call", { name: "message_post", arguments: { body: "hello over http", to: `job:${job.id}` } })).json();
  expect(posted.result.isError).toBeUndefined();
  expect(store.messages(30, `job:${job.id}`).map((m) => [m.body, m.author])).toEqual([["hello over http", `${agent.emoji} ${agent.name}`]]);

  const now = new Date().toISOString();
  const receipt: Receipt = { type: "receipt", run: "r", status: "passed", capability: { name: "agent:codex", version: "v", source: "t" }, revision: "abc", runner: "r1", started_at: now, finished_at: now, origin: "requested", outputs: {} };
  await fetch(new URL("/api/runner/receipt", server.url), { method: "POST", headers: runner, body: JSON.stringify({ job: job.id, receipt }) });
  expect((await rpc("tools/list")).status).toBe(401);
});

test("an agent job that changed nothing, or claims edits not in its diff, gave up: a person's, not done (NS-105)", async () => {
  const runner = { authorization: `Bearer ${await runnerToken(root)}`, "content-type": "application/json" };
  const now = new Date().toISOString();
  const end = async (outputs: Record<string, unknown>) => {
    const job = store.createJob({ goal: "fix it", kind: "agent", pilot: "codex", origin: "test", status: "running", agentProfile: "agent:codex" });
    const receipt: Receipt = { type: "receipt", run: `r-${job.id}`, status: "passed", capability: { name: "agent:codex", version: "v", source: "t" }, revision: "abc", runner: "r1", started_at: now, finished_at: now, origin: "requested", outputs };
    await fetch(new URL("/api/runner/receipt", server.url), { method: "POST", headers: runner, body: JSON.stringify({ job: job.id, receipt }) });
    return store.job(job.id)!;
  };
  const nothing = await end({ files: 0, summary: "I fixed the bug in lanes.ts." });
  expect(nothing.status).toBe("needs-decision");
  expect(nothing.summary).toStartWith("gave up: changed nothing");
  const claimed = await end({ files: 1, unbacked: ["lanes.test.ts"], summary: "Added a test in lanes.test.ts." });
  expect(claimed.status).toBe("needs-decision");
  expect(claimed.summary).toContain("gave up: claims edits to lanes.test.ts that are not in its diff");
  expect((await end({ files: 2, summary: "Fixed it, with a test." })).status).toBe("done");
});
