// The outer loop with a fake runner and scripted pilots: authority, budgets and
// decisions are coordinator policy and must hold whatever the pilot says.

import { describe, expect, test } from "bun:test";
import type { CapabilityAd, Receipt } from "../../../packages/protocol/src/index.ts";
import type { NeedleConfig } from "./config.ts";
import { plan, type PlanItem } from "../../haystack/src/plan.ts";
import { clearAttempts, runCapability, runTask, type Coordinator } from "./coordinator.ts";
import { DeterministicPilot, score, type Decision, type Pilot } from "./pilots.ts";
import type { Runner } from "./runner-client.ts";
import { Store, type JobStatus } from "./store.ts";

const CAPS: CapabilityAd[] = [
  { name: "verify", description: "Check the register, pins and ratchets", permissions: ["repository:read"], intrinsic: true },
  { name: "repo:test", description: "Run the repository's ordinary test suite", permissions: ["repository:read"], intrinsic: false },
  { name: "land", description: "Run the landing procedure", permissions: ["repository:write"], intrinsic: true },
];

function fakeRunner(status: (cap: string) => Receipt["status"] = () => "passed"): { connect: Coordinator["connect"]; ran: string[] } {
  const ran: string[] = [];
  const runner: Runner = {
    hello: { type: "hello", protocol: 1, runner: "fake:1", project: "t/p", revision: "abc123", capabilities: CAPS, slots: 1 },
    async run(req, onEvent) {
      ran.push(req.capability);
      onEvent?.({ type: "event", run: req.run, seq: 1, kind: "started", at: new Date().toISOString() });
      const now = new Date().toISOString();
      return {
        type: "receipt",
        run: req.run,
        status: status(req.capability),
        capability: { name: req.capability, version: "v", source: "fake" },
        revision: "abc123",
        runner: "fake:1",
        started_at: now,
        finished_at: now,
        outputs: {},
      };
    },
    cancel() {},
    async close() {},
  };
  return { connect: async () => runner, ran };
}

const CONFIG: NeedleConfig = { repository: { id: "t/p" } };

function coordinator(connect: Coordinator["connect"]): Coordinator {
  return { root: "/nonexistent", config: CONFIG, store: new Store(":memory:"), connect };
}

const scripted = (...decisions: Decision[]): Pilot => ({
  name: "pilot:scripted",
  next: async () => decisions.shift() ?? { type: "finish", summary: "out of script", outcome: "done" },
});

describe("coordinator", () => {
  test("a task records the job, the pilot's plan, the run and its receipt", async () => {
    const { connect, ran } = fakeRunner();
    const c = coordinator(connect);
    const job = await runTask(c, "run the tests", { pilot: new DeterministicPilot() });
    expect(job.status).toBe("done");
    expect(ran).toEqual(["repo:test"]);
    expect(c.store.runs({ jobId: job.id }).map((r) => r.status)).toEqual(["passed"]);
    expect(c.store.traceOf(job.id).map((t) => t.kind)).toEqual(["plan", "plan", "call", "receipt", "finish"]);
    expect(c.store.runners()[0]?.id).toBe("fake:1");
  });

  test("a pilot cannot talk its way past authority", async () => {
    const { connect, ran } = fakeRunner();
    const c = coordinator(connect);
    const job = await runTask(c, "ship it", { pilot: scripted({ type: "run", capability: "land", why: "the user wants it" }) });
    expect(job.status).toBe("needs-decision");
    expect(job.summary).toContain("--allow repository:write");
    expect(ran).toEqual([]);
  });

  test("granted authority lets the same request run", async () => {
    const { connect, ran } = fakeRunner();
    const c = coordinator(connect);
    const job = await runTask(c, "ship it", {
      pilot: scripted({ type: "run", capability: "land" }, { type: "finish", summary: "landed", outcome: "done" }),
      allow: ["repository:write"],
    });
    expect(job.status).toBe("done");
    expect(ran).toEqual(["land"]);
  });

  test("an ask is read-only whatever was allowed", async () => {
    const { connect, ran } = fakeRunner();
    const c = coordinator(connect);
    const job = await runTask(c, "can we land?", { kind: "ask", pilot: scripted({ type: "run", capability: "land" }), allow: ["repository:write"] });
    expect(job.status).toBe("needs-decision");
    expect(ran).toEqual([]);
  });

  test("an unadvertised capability is refused back to the pilot, which may continue", async () => {
    const { connect, ran } = fakeRunner();
    const c = coordinator(connect);
    const job = await runTask(c, "x", { pilot: scripted({ type: "run", capability: "repo:nope" }, { type: "run", capability: "verify" }) });
    expect(job.status).toBe("done");
    expect(ran).toEqual(["verify"]);
    expect(c.store.traceOf(job.id).some((t) => t.kind === "held" && t.body.includes("repo:nope"))).toBe(true);
  });

  test("a pilot question stops the job and lands in the room", async () => {
    const { connect } = fakeRunner();
    const c = coordinator(connect);
    const job = await runTask(c, "burn down the P1s", { pilot: scripted({ type: "ask", question: "Which P1 first?" }) });
    expect(job.status).toBe("needs-decision");
    expect(c.store.messages(5).map((m) => [m.subject, m.body])).toEqual([[`job:${job.id}`, "Which P1 first?"]]);
  });

  test("the step budget bounds a pilot that never finishes", async () => {
    const { connect, ran } = fakeRunner();
    const c = coordinator(connect);
    const looping: Pilot = { name: "pilot:loop", next: async () => ({ type: "run", capability: "verify" }) };
    const job = await runTask(c, "x", { pilot: looping, maxSteps: 3 });
    expect(job.status).toBe("needs-decision");
    expect(ran).toEqual(["verify", "verify", "verify"]);
  });

  test("failed receipts make a failed job", async () => {
    const { connect } = fakeRunner(() => "failed");
    const c = coordinator(connect);
    expect((await runCapability(c, "repo:test", {})).status).toBe("failed");
    expect((await runTask(c, "run the tests", { pilot: new DeterministicPilot() })).status).toBe("failed");
  });

  test("a refused attempt, or a failed one a person cleared, does not hold the item for review (NS-184)", () => {
    const c = coordinator(fakeRunner().connect);
    const items: PlanItem[] = ["AA-1", "AA-2", "AA-3"].map((id) => ({ id, what: id, kind: "task", state: "open", pri: "P1", needs: [], owner: "agent" }));
    const attempt = (subject: string, status: JobStatus) => c.store.updateJob(c.store.createJob({ goal: subject, kind: "agent", origin: "test", subject, agentProfile: "agent:claude" }).id, { status });
    attempt("AA-1", "refused");
    attempt("AA-2", "failed");
    attempt("AA-3", "failed");
    const forOf = () => Object.fromEntries(plan(items, c.store.workBySubject()).next.map((n) => [n.item.id, n.for]));
    expect(forOf()).toEqual({ "AA-1": "agent", "AA-2": "human", "AA-3": "human" });
    expect(() => clearAttempts(c, ["AA-1"], { by: "joe" })).toThrow("no failed attempt");
    expect(clearAttempts(c, [], { by: "joe" })).toEqual([{ item: "AA-2", job: 2 }, { item: "AA-3", job: 3 }]);
    expect(forOf()).toEqual({ "AA-1": "agent", "AA-2": "agent", "AA-3": "agent" });
    expect(clearAttempts(c, [], { by: "joe" })).toEqual([]);
  });

  test("a receipt seen twice is recorded once", () => {
    const store = new Store(":memory:");
    const r: Receipt = {
      type: "receipt", run: "run-1", status: "passed", capability: { name: "pins", version: "v", source: "s" },
      revision: "r", runner: "x", started_at: "t", finished_at: "t", outputs: {}, origin: "direct",
    };
    expect(store.recordReceipt(r, null)).toBe(true);
    expect(store.recordReceipt(r, null)).toBe(false);
  });
});

describe("deterministic pilot", () => {
  test("ranks by capability name before description", () => {
    expect(score("run the tests", CAPS[1]!)).toBeGreaterThan(score("run the tests", CAPS[0]!));
    expect(score("verify the repository", CAPS[0]!)).toBe(3);
  });

  test("asks when nothing matches", async () => {
    const d = await new DeterministicPilot().next({ project: "p", revision: "r", goal: "make coffee", kind: "task", capabilities: CAPS, allowed: [], messages: [], history: [] });
    expect(d.type).toBe("ask");
  });
});
