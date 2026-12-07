// needle serve: the local Space Needle daemon. Ticks Needlefile schedules,
// accepts Haystack telemetry, hands agent jobs to listening Haystack actors,
// exposes the project to agents as JSON, and serves the project page.
//
// Threat model for now: same-user local processes are trusted (they could run
// the agents themselves). The guard below is about browsers: other websites
// must not be able to drive this server (CSRF, DNS rebinding). Runner
// endpoints additionally need the token in .needle/token.

import { chmodSync, existsSync } from "node:fs";
import page from "./page/index.html";
import { agentProfiles, agentResult, applyAgentPatch, cancelJob, dispatchAgent, rejectAgentPatch, runCapability, runTask, type Coordinator } from "./coordinator.ts";
import { dashboard, invalidate } from "./dashboard.ts";
import { accept } from "./ingest.ts";
import { GRANTS, mcpSession, type Grant } from "./mcp.ts";
import { orient } from "./orient.ts";
import { tick } from "./schedules.ts";
import { sweepStalls } from "./stalls.ts";
import { bindSource } from "../../../packages/protocol/src/source.ts";
import type { Hello, Receipt, RunEvent } from "../../../packages/protocol/src/index.ts";
import type { Job, JobKind } from "./store.ts";

export interface ServeOptions {
  port: number;
  schedules: boolean;
  actor?: boolean;
  tickMs?: number;
  /** What the code on disk is (NS-312); defaults to hs's source identity. */
  source?: () => string;
  /** Called once when the source changed under this process: the CLI restarts it. */
  onStale?: (why: string) => void;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const HS_CLI = new URL("../../../apps/haystack/src/cli.ts", import.meta.url).pathname;

export async function runnerToken(root: string): Promise<string> {
  const path = `${root}/.needle/token`;
  if (existsSync(path)) return (await Bun.file(path).text()).trim();
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex");
  await Bun.write(path, `${token}\n`);
  chmodSync(path, 0o600);
  return token;
}

/** Refuses requests a browser was tricked into sending: foreign Host, foreign Origin, or non-JSON writes. */
function guard(req: Request, port: number): Response | null {
  const host = req.headers.get("host") ?? "";
  if (!new RegExp(`^(127\\.0\\.0\\.1|localhost|\\[::1\\]):${port}$`).test(host)) return json({ error: "unexpected Host" }, 403);
  if (req.method === "GET" || req.method === "HEAD") return null;
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== host) return json({ error: "cross-origin write refused" }, 403);
  if (!req.headers.get("content-type")?.startsWith("application/json")) return json({ error: "writes must be application/json" }, 415);
  return null;
}

/**
 * Tells the person something out of band. With `[postbox] voice = "PAL"`, a pal says it through its outlets
 * (the inbox, system notifications, Slack…); otherwise it goes to the inbox as the agent.
 */
export async function announce(c: Coordinator, a: { subject: string; body: string; ref: string; agent?: { name: string; emoji: string } }) {
  const voice = c.config.postbox?.voice;
  if (voice) {
    const { createPals } = await import("../../pals/src/pals.ts");
    const pals = createPals();
    if (pals.find(voice)) {
      // The pal relays; it never speaks as the agent. The agent is named in the words, not the byline.
      const from = a.agent ? `From ${a.agent.emoji} ${a.agent.name}: ` : "";
      await pals.say(voice, `${from}${a.body}`.trim(), { to: "you", subject: a.subject });
      return;
    }
  }
  const { post } = await import("../../../packages/postbox/src/postbox.ts");
  post({ from: { name: a.agent?.name ?? "needle", emoji: a.agent?.emoji, kind: "agent" }, board: "inbox", to: "you", subject: a.subject, body: a.body, refs: [a.ref] });
}

export async function serve(c: Coordinator, opts: ServeOptions) {
  const token = await runnerToken(c.root);
  const authorized = (req: Request) => req.headers.get("authorization") === `Bearer ${token}`;
  // Job-scoped MCP tokens, minted when a runner claims an agent job: the agent reaches needle over HTTP
  // with the grant its profile declares, and the token dies with the job (receipt, cancel, restart).
  const jobTokens = new Map<string, { job: number; mcp: ReturnType<typeof mcpSession> }>();
  const revoke = (job: number) => {
    for (const [t, s] of jobTokens) if (s.job === job) (s.mcp.end(), jobTokens.delete(t));
  };
  // The code this process started with (NS-312). Once the source moves on, a lazy import would mix new code with
  // old, so the server stops judging: no schedule ticks, no writes, and the CLI restarts it.
  const source = bindSource(opts.source);
  let staleSaid: string | undefined;
  const stale = (): string | undefined => {
    if (staleSaid) return staleSaid;
    const now = source.changed();
    if (!now) return undefined;
    staleSaid = `needle's code changed since it started (${source.at} → ${now}); it will not judge with mixed code`;
    console.log(staleSaid);
    opts.onStale?.(staleSaid);
    return staleSaid;
  };
  let ticking = false;
  const doTick = async () => {
    if (ticking || stale()) return;
    ticking = true;
    try {
      for (const r of await tick(c)) console.log(r.job ? `schedule ${r.name} → job ${r.job.id} ${r.job.status}` : `schedule ${r.name} held`);
    } catch (e) {
      console.error(`tick failed: ${(e as Error).message}`);
    } finally {
      ticking = false;
    }
  };
  if (opts.schedules) setInterval(doTick, opts.tickMs ?? 30_000);
  // The stall watchdog runs whenever needle serves, schedules or not (NS-175).
  const watchStalls = () => {
    if (stale()) return;
    let swept: ReturnType<typeof sweepStalls> = [];
    try {
      swept = sweepStalls(c);
    } catch (e) {
      return console.error(`stall watch failed: ${(e as Error).message}`);
    }
    for (const j of swept) {
      console.log(`job ${j.id} ${j.summary}`);
      revoke(j.id);
      void announce(c, { subject: `${j.subject ?? `job ${j.id}`} stalled`, body: j.summary ?? "", ref: `needle/${c.config.repository.id}/job/${j.id}` }).catch(() => null);
    }
  };
  const stallTimer = setInterval(watchStalls, opts.tickMs ?? 30_000);
  stallTimer.unref?.();
  // Pals wake on their own schedules while needle runs its own (pals can only talk).
  if (opts.schedules && c.config.postbox?.pals)
    setInterval(async () => {
      if (stale()) return;
      try {
        const { createPals } = await import("../../pals/src/pals.ts");
        const household = createPals();
        for (const d of await household.tick()) if (d.said) console.log(`pal ${d.pal}: ${d.said.body.split("\n")[0]!.slice(0, 80)}`);
        // The lounge is not silent until spoken to: an ambient turn when it has been quiet (pals/ambient.ts).
        const { ambient } = await import("../../pals/src/ambient.ts");
        await ambient(household).catch(() => null);
      } catch (e) {
        console.error(`pals tick failed: ${(e as Error).message}`);
      }
    }, opts.tickMs ?? 30_000);

  const routes = {
    "/": page,
    "/api/orient": () => json(orient(c)),
    "/api/dashboard": async () => {
      try {
        return json(await dashboard(c));
      } catch (e) {
        return json({ error: (e as Error).message }, 500);
      }
    },
    // Run a support task or gate from the page. Read authority only: the page cannot grant more.
    "/api/run": {
      POST: async (req: Request) => {
        const { capability } = (await req.json()) as { capability?: string };
        if (!capability) return json({ error: "capability is required" }, 400);
        invalidate();
        const started = new Promise<Job>((resolve, reject) => {
          runCapability(c, capability, {}, { origin: "web", allow: [], onProgress: (p) => p.type === "job" && resolve(p.job) })
            .then(() => invalidate())
            .catch(reject);
        });
        return json(await started, 202);
      },
    },
    "/api/agents": async () => json(await agentProfiles(c.root)),
    "/api/jobs": {
      GET: () => json(c.store.jobs(50)),
      // Pilot jobs over HTTP get read authority only. Agent jobs are queued for a listening runner and produce patches, never direct changes.
      POST: async (req: Request) => {
        const body = (await req.json()) as { goal?: string; kind?: JobKind; pilot?: string; agent?: string };
        if (!body.goal?.trim()) return json({ error: "goal is required" }, 400);
        if (body.kind === "agent") {
          try {
            return json(await dispatchAgent(c, body.goal, { agent: body.agent ?? "claude", origin: "web" }), 202);
          } catch (e) {
            return json({ error: (e as Error).message }, 400);
          }
        }
        const started = new Promise<Job>((resolve, reject) => {
          runTask(c, body.goal!, {
            kind: body.kind === "ask" ? "ask" : "task",
            pilot: body.pilot,
            origin: "http",
            allow: [],
            onProgress: (p) => p.type === "job" && resolve(p.job),
          }).catch(reject);
        });
        return json(await started, 202);
      },
    },
    "/api/jobs/:id": (req: Request & { params: { id: string } }) => {
      const id = Number(req.params.id);
      const job = c.store.job(id);
      if (!job) return json({ error: "not found" }, 404);
      return json({ job, trace: c.store.traceOf(id), runs: c.store.runs({ jobId: id, limit: 100 }), events: job.kind === "agent" ? c.store.agentEvents(id) : [] });
    },
    "/api/jobs/:id/cancel": {
      POST: (req: Request & { params: { id: string } }) => {
        try {
          return json(cancelJob(c, Number(req.params.id), "web"));
        } catch (e) {
          return json({ error: (e as Error).message }, 409);
        }
      },
    },
    "/api/jobs/:id/apply": {
      POST: async (req: Request & { params: { id: string } }) => {
        try {
          return json({ stat: await applyAgentPatch(c, Number(req.params.id), { by: "web" }) });
        } catch (e) {
          return json({ error: (e as Error).message }, 409);
        }
      },
    },
    "/api/jobs/:id/patch": (req: Request & { params: { id: string } }) => {
      const r = agentResult(c, Number(req.params.id));
      if (!r) return json({ error: "no agent result yet" }, 404);
      return json({ patch: r.patch, stat: r.stat, files: r.files, gates: r.gates, summary: r.summary });
    },
    "/api/jobs/:id/reject": {
      POST: async (req: Request & { params: { id: string } }) => {
        const { reason } = (await req.json()) as { reason?: string };
        if (!reason?.trim()) return json({ error: "reason is required" }, 400);
        try {
          rejectAgentPatch(c, Number(req.params.id), { by: "web", reason: reason.trim() });
          return json({ ok: true });
        } catch (e) {
          return json({ error: (e as Error).message }, 409);
        }
      },
    },
    "/api/telemetry": {
      POST: async (req: Request) => {
        try {
          return json({ accepted: accept(c.store, await req.json()) });
        } catch (e) {
          return json({ error: (e as Error).message }, 400);
        }
      },
    },
    "/api/messages": {
      GET: () => json(c.store.messages(50)),
      POST: async (req: Request) => {
        const body = (await req.json()) as { body?: string; author?: string; subject?: string };
        if (!body.body?.trim()) return json({ error: "body is required" }, 400);
        const message = c.store.postMessage(body.body, body.author ?? "you", body.subject);
        invalidate();
        // A local agent watches the room: it answers with read-only Haystack capabilities.
        if (c.config.chat?.pilot !== "off" && !body.subject) void answer(c, body.body);
        return json(message, 201);
      },
    },
    "/api/tick": { POST: async () => json(await tick(c)) },

    // ---- agent MCP over HTTP (job token required; JSON responses, no SSE stream) ----
    "/mcp": {
      GET: () => new Response(null, { status: 405, headers: { allow: "POST" } }),
      POST: async (req: Request) => {
        const s = jobTokens.get(/^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "");
        const status = s && c.store.job(s.job)?.status;
        if (!s || (status !== "queued" && status !== "running")) return json({ error: "job token required" }, 401);
        let msg: any;
        try {
          msg = await req.json();
        } catch {
          return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400);
        }
        if (Array.isArray(msg)) return json((await Promise.all(msg.map(s.mcp.handle))).filter(Boolean));
        const response = await s.mcp.handle(msg);
        return response ? json(response) : new Response(null, { status: 202 });
      },
    },

    // ---- runner phone-home (token required) ----
    "/api/runner/hello": {
      POST: async (req: Request) => {
        if (!authorized(req)) return json({ error: "runner token required" }, 401);
        c.store.sawRunner((await req.json()) as Hello);
        return json({ ok: true });
      },
    },
    "/api/runner/claim": {
      POST: async (req: Request) => {
        if (!authorized(req)) return json({ error: "runner token required" }, 401);
        const { runner, agents, grants } = (await req.json()) as { runner: string; agents: string[]; grants?: Record<string, string[]> };
        c.store.touchRunner(runner);
        const job = c.store.claimAgentJob(runner, agents ?? []);
        if (!job) return new Response(null, { status: 204 });
        const agent = c.store.agent(job.agent_id);
        c.store.trace(job.id, runner, "claim", `claimed by ${runner} for ${agent ? `${agent.emoji} ${agent.name}` : "an unnamed agent"}`);
        const grant = (grants?.[job.pilot ?? ""] ?? ["read", "message"]).filter((g): g is Grant => (GRANTS as readonly string[]).includes(g));
        const mcpToken = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex");
        const author = agent ? `${agent.emoji} ${agent.name}` : `agent:${job.pilot}`;
        jobTokens.set(mcpToken, { job: job.id, mcp: mcpSession(c, { grants: grant, author, version: "0.1.0", job: job.id }) });
        return json({ job, agent, mcp: { url: `${server.url.href}mcp`, token: mcpToken } });
      },
    },
    "/api/runner/events": {
      POST: async (req: Request) => {
        if (!authorized(req)) return json({ error: "runner token required" }, 401);
        const { job, events } = (await req.json()) as { job: number; events: RunEvent[] };
        for (const e of events) c.store.recordEvent(e);
        const current = c.store.job(job);
        if (current) c.store.updateJob(job, {}); // progress keeps the job from looking stale
        // A job no longer running (cancelled, or stopped as stalled) tells its runner to stop.
        return json({ cancelled: !!current && current.status !== "running" });
      },
    },
    "/api/runner/receipt": {
      POST: async (req: Request) => {
        if (!authorized(req)) return json({ error: "runner token required" }, 401);
        const { job, receipt } = (await req.json()) as { job: number; receipt: Receipt };
        c.store.recordReceipt(receipt, job);
        revoke(job);
        const o = receipt.outputs as { summary?: string | null; files?: number; reason?: string; unbacked?: string[]; lane?: { commits?: number } };
        // An agent that changed nothing, or claims edits its diff does not show, gave up: a person's, not done (NS-105).
        const gaveUp = receipt.status !== "passed" ? undefined : !o.files && !(o.lane?.commits ?? 0) ? "gave up: changed nothing" : o.unbacked?.length ? `gave up: claims edits to ${o.unbacked.slice(0, 5).join(", ")} that are not in its diff` : undefined;
        const current = c.store.job(job);
        // Only a running job takes its receipt's verdict: a cancelled or stalled job's hand-off stands (NS-175).
        if (current && current.status === "running") {
          // refused: the harness declined to start (red base, day's cap); that is not the item's failure (NS-184).
          const status = gaveUp ? "needs-decision" : receipt.status === "passed" ? "done" : receipt.status === "refused" ? "refused" : "failed";
          const summary = [gaveUp, o.summary?.trim().split("\n").at(-1), o.files ? `${o.files} files changed — review with \`needle patch ${job}\`` : gaveUp ? undefined : "no changes", o.reason]
            .filter(Boolean)
            .join(" · ");
          c.store.updateJob(job, { status, summary });
        }
        c.store.trace(job, receipt.runner, "receipt", `agent ${receipt.status}`, { run: receipt.run });
        // Friction the agent wrote down is intake: it goes into the notes now, signed by the agent, whatever becomes of the patch.
        const friction = (receipt.outputs as { friction?: unknown }).friction;
        if (Array.isArray(friction) && friction.length) {
          const { addNote } = await import("../../haystack/src/notes.ts");
          const { readHaystackConfig } = await import("../../../packages/protocol/src/index.ts");
          const register = await readHaystackConfig(c.root).then((h) => h.register).catch(() => undefined);
          const who = c.store.agent(c.store.job(job)?.agent_id ?? null)?.name ?? `job-${job}`;
          for (const text of friction.filter((f): f is string => typeof f === "string").slice(0, 10)) await addNote(c.root, register ?? {}, `${text} (job ${job})`, who);
          c.store.trace(job, receipt.runner, "friction", `${friction.length} note${friction.length === 1 ? "" : "s"} filed`);
        }
        // Tell the person, in their own inbox, as the agent.
        const done = c.store.job(job);
        if (c.config.postbox?.inbox && done && done.status !== "cancelled") {
          const agent = c.store.agent(done.agent_id);
          const ready = receipt.status === "passed" && (o.files ?? 0) > 0 && !gaveUp;
          const state = ready ? "is ready for your review" : gaveUp ? gaveUp : `ended: ${receipt.status}`;
          const subject = `${done.subject ?? `job ${job}`} ${state}`;
          const body = (o.summary ?? "").trim().split("\n")[0]!.slice(0, 300) + (ready ? `\nReview: needle patch ${job} · apply: needle apply ${job} --close --commit` : "");
          await announce(c, { subject, body, ref: `needle/${c.config.repository.id}/job/${job}`, agent: agent ? { name: agent.name, emoji: agent.emoji } : undefined });
        }
        return json({ ok: true });
      },
    },
  };

  type Handler = (req: any) => Response | Promise<Response>;
  const bound = { port: 0 };
  const wrap =
    (h: Handler): Handler =>
    (req: Request): Response | Promise<Response> =>
      guard(req, bound.port) ?? (req.method !== "GET" && req.method !== "HEAD" && stale() ? json({ error: stale() }, 503) : h(req));
  const guarded: Record<string, unknown> = {};
  for (const [path, handler] of Object.entries(routes)) {
    if (path === "/") guarded[path] = handler;
    else if (typeof handler === "function") guarded[path] = wrap(handler as Handler);
    else guarded[path] = Object.fromEntries(Object.entries(handler).map(([m, h]) => [m, wrap(h as Handler)]));
  }
  const server = Bun.serve({
    port: opts.port,
    hostname: "127.0.0.1",
    routes: guarded as any,
    development: process.env.NODE_ENV !== "production",
  });
  bound.port = server.port!;
  // The watchdog stops with the server, so a stopped server's store is never swept after it closes.
  const stop = server.stop.bind(server);
  server.stop = ((closeActive?: boolean) => (clearInterval(stallTimer), stop(closeActive))) as typeof server.stop;

  console.log(`needle serving ${c.config.repository.id} at ${server.url}`);
  console.log(`  telemetry: HAYSTACK_TELEMETRY=${server.url}api/telemetry`);
  console.log(`  schedules: ${opts.schedules ? `ticking every ${(opts.tickMs ?? 30_000) / 1000}s` : "off"}`);

  if (opts.actor) {
    // The local actor: a Haystack listener started beside the tower, phoning home like any remote runner would.
    const actor = Bun.spawn([process.execPath, HS_CLI, "--root", c.root, "listen", "--needle", server.url.href], {
      env: { ...process.env, NEEDLE_TOKEN: token },
      stdout: "inherit",
      stderr: "inherit",
    });
    const stop = () => actor.kill();
    process.on("exit", stop);
    process.on("SIGINT", () => (stop(), process.exit(0)));
    process.on("SIGTERM", () => (stop(), process.exit(0)));
    console.log(`  actor: hs listen (pid ${actor.pid})`);
  }
  return server;
}

/** The room's listener: a pilot (from [chat] pilot, default the test pilot) answers as a named agent. */
async function answer(c: Coordinator, question: string) {
  const pilot = c.config.chat?.pilot ?? "test";
  try {
    const job = await runTask(c, question, { kind: "ask", pilot, origin: "chat" });
    const agent = c.store.agent(job.agent_id);
    c.store.postMessage(job.summary ?? "(no answer)", agent ? `${agent.emoji} ${agent.name}` : `pilot:${pilot}`, `job:${job.id}`);
  } catch (e) {
    c.store.postMessage(`I could not answer: ${(e as Error).message}`, `pilot:${pilot}`);
  } finally {
    invalidate();
  }
}
