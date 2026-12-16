import { expect, test } from "bun:test";
import type { Receipt } from "../../../packages/protocol/src/index.ts";
import type { NeedleConfig } from "./config.ts";
import type { Coordinator } from "./coordinator.ts";
import { orient } from "./orient.ts";
import { Store } from "./store.ts";

const CONFIG: NeedleConfig = { repository: { id: "t/p" } };

test("RECENT omits MCP read-tool run jobs and their receipts", () => {
  const store = new Store(":memory:");
  const c: Coordinator = { root: process.cwd(), config: CONFIG, store };
  const mcpJob = store.createJob({ goal: "run verify", kind: "run", origin: "mcp:run_capability", agentProfile: "runner:local" });
  const cliJob = store.createJob({ goal: "run verify", kind: "run", origin: "cli", agentProfile: "runner:local" });

  for (const [job, run] of [[mcpJob, "mcp-run"], [cliJob, "cli-run"]] as const) {
    store.updateJob(job.id, { status: "done", summary: "verify passed" });
    const receipt: Receipt = {
      type: "receipt", run, status: "passed", capability: { name: "verify", version: "v", source: "test" },
      revision: "abc123", runner: "test", started_at: "2026-01-01T00:00:00.000Z", finished_at: "2026-01-01T00:00:01.000Z", outputs: {}, origin: "requested",
    };
    store.recordReceipt(receipt, job.id);
  }

  expect(orient(c).recent.map((fact) => fact.ref).sort()).toEqual([`job:${cliJob.id}`, "run:cli-run"]);
  expect(store.runs({ jobId: mcpJob.id })).toHaveLength(1);
});

test("NEEDS ATTENTION reads Haystack's feed when one was run, instead of every open P1 (NS-322)", () => {
  const store = new Store(":memory:");
  const c: Coordinator = { root: process.cwd(), config: CONFIG, store };
  const receipt = (run: string, capability: string, outputs: Record<string, unknown>): Receipt => ({
    type: "receipt", run, status: "passed", capability: { name: capability, version: "v", source: "test" },
    revision: "abc123", runner: "test", started_at: "2026-01-01T00:00:00.000Z", finished_at: "2026-01-01T00:00:01.000Z", outputs, origin: "requested",
  });
  store.recordReceipt(receipt("v1", "verify", { attention: [{ id: "X-1", what: "a P1 requirement", kind: "requirement", pri: "P1", source: "r.md:3" }] }), null);
  expect(orient(c).attention.map((a) => a.text)).toContain("X-1 P1 requirement: a P1 requirement");
  store.recordReceipt(receipt("a1", "attention", { needs: [{ says: "Decide X-4: choose a licence", next: "hs register" }], watching: [] }), null);
  const texts = orient(c).attention.map((a) => a.text);
  expect(texts).toContain("Decide X-4: choose a licence — hs register");
  expect(texts.some((t) => t.startsWith("X-1 "))).toBe(false);
});
