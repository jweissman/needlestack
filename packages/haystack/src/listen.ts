// hs listen: a persistent runner that phones home to a Space Needle for agent
// jobs. Outbound only — it never opens a port — and it only ever starts agent
// profiles this repository declares.

import { PROTOCOL_VERSION, type Hello, type Receipt, type RunEvent } from "../../protocol/src/index.ts";
import { runAgent } from "./actor.ts";
import { advertise, catalog } from "./capabilities.ts";
import type { RunContext } from "./execute.ts";

export interface ListenOptions {
  needle: string;
  token: string;
  project: string;
  once?: boolean;
  pollMs?: number;
  log?: (line: string) => void;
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

  let stop = false;
  process.on("SIGTERM", () => (stop = true));
  process.on("SIGINT", () => (stop = true));
  while (!stop) {
    let job: { id: number; goal: string; pilot: string } | null = null;
    let named: { name: string; emoji: string } | undefined;
    let mcp: { url: string; token: string } | undefined;
    try {
      const grants = Object.fromEntries(Object.entries(ctx.config.agent ?? {}).map(([name, p]) => [name, p.grant ?? ["read", "message"]]));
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
        receipt = await runAgent(ctx, { id: job.id, goal: job.goal, agent: job.pilot, name: named?.name, emoji: named?.emoji, mcp }, ctx.root, { emit, cancelled: () => cancelled }, base);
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
    }
    if (opts.once) return 0;
    if (!job) await Bun.sleep(opts.pollMs ?? 2000);
  }
  return 0;
}
