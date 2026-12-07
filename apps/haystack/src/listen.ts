// hs listen: a persistent runner that phones home to a Space Needle for agent
// jobs. Outbound only — it never opens a port — and it only ever starts agent
// profiles this repository declares.

import { PROTOCOL_VERSION, type Hello, type Receipt, type RunEvent } from "../../../packages/protocol/src/index.ts";
import { type ActorIO, agentRun } from "./actor.ts";
import { advertise, catalog } from "./capabilities.ts";
import type { RunContext } from "./execute.ts";

/** What listen tells the lobby (packages/postbox/src/lobby.ts); injected so tests and other hosts choose. */
export type EnterLobby = (p: {
  id?: string; kind: "worker" | "agent"; name: string; emoji?: string; what: string; intent: string;
  pid?: number; parent?: string; detail?: Record<string, string | number>;
}) => { leave(): void; update(patch: { intent?: string }): void };

export interface ListenOptions {
  needle: string;
  token: string;
  project: string;
  once?: boolean;
  pollMs?: number;
  log?: (line: string) => void;
  /** Enter the lobby: this worker while it listens, and each agent session while it runs. */
  lobby?: EnterLobby;
  /** What the code on disk is (NS-312); defaults to hs's source identity. */
  source?: () => string;
}

export async function listen(ctx: RunContext, opts: ListenOptions): Promise<number> {
  const log = opts.log ?? ((l: string) => console.error(`hs listen: ${l}`));
  const base = opts.needle.replace(/\/$/, "");
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${opts.token}` },
      body: JSON.stringify(body),
    });
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
    return res.json() as Promise<any>;
  };

  const agents = Object.entries(ctx.config.agent ?? {}).map(([name, p]) => ({ name, description: p.description, permissions: p.permissions ?? [] }));
  // The ladder is a profile too: hs work, cheapest agent first, climbing only when stuck.
  if (ctx.config.work?.ladder?.length)
    agents.push({ name: "ladder", description: `cheapest first: ${ctx.config.work.ladder.join(" → ")}`, permissions: [...new Set(ctx.config.work.ladder.flatMap((n) => ctx.config.agent?.[n]?.permissions ?? []))] });
  const hello: Hello = {
    type: "hello",
    protocol: PROTOCOL_VERSION,
    runner: ctx.runner,
    project: opts.project,
    revision: ctx.revision,
    capabilities: catalog(ctx.config).map(advertise),
    slots: 1,
    agents,
  };
  await post("/api/runner/hello", hello);
  log(`${ctx.runner} listening to ${base} for ${agents.map((a) => a.name).join(", ") || "no agents"}`);
  const idle = `waiting for agent jobs from needle at ${base} (${agents.map((a) => a.name).join(", ") || "no agents"})`;
  const me = opts.lobby?.({ kind: "worker", name: "hs listen", emoji: "🎧", what: "hs listen", intent: idle, detail: { project: opts.project, runner: ctx.runner } });
  const myId = `worker-${process.pid}`;

  let stop = false;
  process.on("SIGTERM", () => (stop = true));
  process.on("SIGINT", () => (stop = true));
  // The code this listener started with (NS-312): it takes no job once the source moves on, so an agent's work is
  // never judged by a mix of old and new modules. needle serve --actor restarts it; alone, start it again.
  const { bindSource } = await import("../../../packages/protocol/src/source.ts");
  const source = bindSource(opts.source);
  while (!stop) {
    const moved = source.changed();
    if (moved) {
      log(`hs's code changed since this listener started (${source.at} → ${moved}); stopping before the next job. Start it again to use the new code.`);
      me?.leave();
      return 75;
    }
    let job: { id: number; goal: string; pilot: string; lane?: string } | null = null;
    let named: { name: string; emoji: string } | undefined;
    let mcp: { url: string; token: string } | undefined;
    try {
      const grants = { ladder: ["read", "message"], ...Object.fromEntries(Object.entries(ctx.config.agent ?? {}).map(([name, p]) => [name, p.grant ?? ["read", "message"]])) };
      const claimed = await post("/api/runner/claim", { runner: ctx.runner, agents: agents.map((a) => a.name), grants });
      job = claimed?.job ?? null;
      named = claimed?.agent ?? undefined;
      mcp = claimed?.mcp ?? undefined;
    } catch (e) {
      log(`claim failed: ${(e as Error).message}`);
    }
    if (job) {
      log(`job ${job.id}: ${named ? `${named.emoji} ${named.name}` : job.pilot} (${job.pilot}) — ${job.goal.split("\n")[0]}`);
      // Events are shipped in order through one queue; the reply says whether the job was cancelled.
      let cancelled = false;
      let shipping = Promise.resolve();
      const emit = (event: RunEvent) => {
        shipping = shipping.then(async () => {
          try {
            const r = await post("/api/runner/events", { job: job!.id, events: [event] });
            if (r?.cancelled) cancelled = true;
          } catch (e) {
            log(`event lost: ${(e as Error).message}`);
          }
        });
      };
      let receipt: Receipt;
      try {
        const goal = job.goal.split("\n")[0]!.slice(0, 160);
        me?.update({ intent: `running job ${job.id} with ${named ? named.name : `agent:${job.pilot}`}` });
        const spawned = (pid: number) => {
          const p = opts.lobby?.({
            id: `agent-job-${job!.id}`, kind: "agent", name: named?.name ?? `agent:${job!.pilot}`, emoji: named?.emoji, what: `agent:${job!.pilot}`,
            intent: goal, pid, parent: myId, detail: { job: job!.id, needle: base },
          });
          return () => p?.leave();
        };
        receipt =
          job.pilot === "ladder"
            ? await ladderRun(ctx, job, { emit, cancelled: () => cancelled, spawned })
            : await agentRun(ctx, { id: job.id, goal: job.goal, profile: job.pilot, name: named?.name, emoji: named?.emoji, mcp, lane: job.lane }, { emit, cancelled: () => cancelled, spawned }, base);
      } catch (e) {
        const at = new Date().toISOString();
        receipt = {
          type: "receipt", run: `agent-${job.id}-error`, status: "error",
          capability: { name: `agent:${job.pilot}`, version: "unknown", source: "actor" },
          revision: ctx.revision, runner: ctx.runner, started_at: at, finished_at: at,
          outputs: { reason: (e as Error).message }, origin: "requested",
        };
      }
      await shipping;
      await post("/api/runner/receipt", { job: job.id, receipt });
      log(`job ${job.id}: ${receipt.status}`);
      me?.update({ intent: idle });
    }
    if (opts.once) return me?.leave(), 0;
    if (!job) await Bun.sleep(opts.pollMs ?? 2000);
  }
  me?.leave();
  return 0;
}

/**
 * The "ladder" profile: hs work on the job's register item, cheapest agent first ([work] ladder), climbing only
 * when a rung is stuck. It stops at a reviewed patch for a person to apply (needle apply), never landing by itself.
 */
async function ladderRun(ctx: RunContext, job: { id: number; goal: string; subject?: string | null }, io: ActorIO): Promise<Receipt> {
  const { work, renderWork } = await import("./work.ts");
  const started_at = new Date().toISOString();
  const run = `agent-${job.id}-${Date.now().toString(36)}`;
  const item = job.subject ?? /\b([A-Z]+-\d+)\b/.exec(job.goal)?.[1];
  const done = (status: Receipt["status"], outputs: Record<string, unknown>): Receipt => ({
    type: "receipt", run, status, capability: { name: "agent:ladder", version: (ctx.config.work?.ladder ?? []).join(">"), source: ".haystack [work] ladder" },
    revision: ctx.revision, runner: ctx.runner, started_at, finished_at: new Date().toISOString(), outputs, origin: "requested",
  });
  if (!item) return done("refused", { reason: "the ladder works register items; this job names none" });
  const w = await work(ctx, { item, land: false, job: job.id }, io);
  const summary = renderWork(w);
  const gates = [{ name: "land", status: w.status === "ready" ? "passed" : "failed" }];
  // capped or base-red: the harness declined to start, which is not the agent's failure (NS-144, NS-179).
  const status: Receipt["status"] = w.status === "ready" ? "passed" : w.status === "capped" || w.status === "base-red" ? "refused" : "failed";
  return done(status, { summary, files: w.files ?? 0, stat: w.stat ?? "", patch: w.patch ?? null, gates, cost_usd: w.cost, ladder: w.ladder, worker: w.worker, attempts: w.attempts, reason: w.reason });
}

