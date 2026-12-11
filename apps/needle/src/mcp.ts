// needle mcp: Space Needle as an MCP server over stdio (or over HTTP at /mcp
// under `needle serve`, with a job-scoped token), so any agent harness
// (Claude Code, Codex, ...) can orient, inquire, talk and — when granted —
// track work or dispatch agents. What a client may do is fixed when the server
// starts (--grant), not negotiated by the client.
//
// Grants:
//   read      orient, register_list, jobs, job, messages, run_capability (read-only), ask, health, fleet
//   message   message_post
//   register  register_add, register_set (Haystack's register:write capabilities)
//   note      note (raw intake, as `haystack note -m`; triaged by a person)
//   dispatch  dispatch_agent, cancel_job, fleet_work (only where a repository's posture is dispatch)

import { agentResult, cancelJob, currentPlan, dispatchAgent, dispatchItem, observe, runCapability, runTask, type Coordinator } from "./coordinator.ts";
import { orient } from "./orient.ts";

export const GRANTS = ["read", "message", "register", "note", "dispatch"] as const;
export type Grant = (typeof GRANTS)[number];

interface Tool {
  name: string;
  grant: Grant;
  description: string;
  inputSchema: Record<string, unknown>;
  call(args: Record<string, any>): Promise<unknown>;
}

const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: "string", description, ...extra });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

function tools(c: Coordinator, author: string): Tool[] {
  const capability = async (name: string, inputs: Record<string, string>, allow: string[] = []) => {
    const job = await runCapability(c, name, inputs, { origin: `mcp:${author}`, allow });
    const run = c.store.runs({ jobId: job.id, limit: 1 })[0];
    return { job: job.id, status: job.status, summary: job.summary, outputs: run?.receipt.outputs ?? null };
  };
  const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
  return [
    {
      name: "orient",
      grant: "read",
      description: "What is happening in this project: jobs in flight and working agents, what needs attention, recent receipts, register summary, schedules, runners. Every fact has a source and time.",
      inputSchema: obj({}),
      call: async () => orient(c),
    },
    {
      name: "plan",
      grant: "read",
      description: "Long-horizon context: initiatives with progress, items in progress, ready (with reasons and score) and blocked (on what), and the next best items.",
      inputSchema: obj({}),
      call: async () => {
        const { plan: p, faults, observed_at } = await currentPlan(c);
        const slim = (x: { item: { id: string; what: string } }) => ({ ...x, item: { id: x.item.id, what: x.item.what } });
        return { observed_at, faults, initiatives: p.initiatives, next: p.next.slice(0, 8).map(slim), inProgress: p.inProgress.map(slim) };
      },
    },
    {
      name: "stats",
      grant: "read",
      description: "Haystack's project report: register counts and flow from git history, initiatives, blockers, next best, last known gates and ratchets, recent commits and room.",
      inputSchema: obj({ days: { type: "number", description: "window in days (default 7)" } }),
      call: async (a) => (await observe(c, "stats", a.days ? { days: String(a.days) } : {})).outputs,
    },
    {
      name: "report",
      grant: "read",
      description: "A short brief over a window: what shipped, what agents did and cost, how measures moved, where the plan stands, what to watch.",
      inputSchema: obj({ days: { type: "number", description: "window in days (default 7)" } }),
      call: async (a) => {
        const { buildReport } = await import("./report.ts");
        return buildReport(c, a.days ?? 7);
      },
    },
    {
      name: "sessions",
      grant: "read",
      description: "Who is working right now: agent jobs with their latest action, and MCP or hs sessions with their last call.",
      inputSchema: obj({}),
      call: async () => ({
        agents: c.store.jobs(200).filter((j) => j.kind === "agent" && (j.status === "queued" || j.status === "running")).map((j) => ({ ...j, doing: c.store.latestEvent(j.id) })),
        sessions: c.store.sessions(),
      }),
    },
    {
      name: "health",
      grant: "read",
      description: "The project's health meter: defects (open, by priority), features (delivered, proven by pins), debt (debt items, slipped ratchets, untriaged notes); 0–100 each and overall.",
      inputSchema: obj({}),
      call: async () => {
        const { projectHealth } = await import("../../haystack/src/health.ts");
        const { configFor } = await import("../../haystack/src/fleet.ts");
        const { items: _, ...h } = await projectHealth(c.root, await configFor(c.root));
        return h;
      },
    },
    {
      name: "fleet",
      grant: "read",
      description: "Every repository in the fleet side by side (hs fleet): health, next work (optionally one facet: defects, features or debt), each one's needle posture and agents at work.",
      inputSchema: obj({ focus: str("defects, features or debt", { enum: ["defects", "features", "debt"] }) }),
      call: async (a) => {
        const { fleet } = await import("./fleet.ts");
        return fleet(c.root, { focus: a.focus });
      },
    },
    {
      name: "fleet_work",
      grant: "dispatch",
      description: "Put agents on the most urgent items across the fleet, one per repository, where its Needlefile posture is dispatch; elsewhere says what it would do. dry_run to see first.",
      inputSchema: obj({ focus: str("defects, features or debt", { enum: ["defects", "features", "debt"] }), dry_run: { type: "boolean" }, max: { type: "number" } }),
      call: async (a) => {
        const { fleetWork } = await import("./fleet.ts");
        return fleetWork(c.root, { focus: a.focus, dryRun: !!a.dry_run, max: a.max, connect: c.connect });
      },
    },
    {
      name: "register_list",
      grant: "read",
      description: "List the project register (its issue list), optionally filtered.",
      inputSchema: obj({ state: str("open | active | held | closed"), kind: str("defect | requirement | direction | support | friction"), pri: str("e.g. P1"), capability: str("area") }),
      call: async (a) => capability("register", clean(a)),
    },
    {
      name: "run_capability",
      grant: "read",
      description: "Run a named Haystack capability with read authority (e.g. verify, pins, ratchets, repo:test, repo:check). Returns the receipt's outputs.",
      inputSchema: obj({ name: str("capability name"), inputs: { type: "object", additionalProperties: { type: "string" } } }, ["name"]),
      call: async (a) => capability(a.name, a.inputs ?? {}),
    },
    {
      name: "ask",
      grant: "read",
      description: "Ask the project a question; a pilot gathers evidence with read-only capabilities and answers.",
      inputSchema: obj({ question: str("the question"), pilot: str("pilot name from the Needlefile, default test") }, ["question"]),
      call: async (a) => {
        const job = await runTask(c, a.question, { kind: "ask", pilot: a.pilot ?? "test", origin: `mcp:${author}` });
        return { job: job.id, status: job.status, answer: job.summary };
      },
    },
    {
      name: "jobs",
      grant: "read",
      description: "Recent durable jobs, newest first, including agent jobs and their status.",
      inputSchema: obj({ limit: { type: "number" } }),
      call: async (a) => c.store.jobs(a.limit ?? 20),
    },
    {
      name: "job",
      grant: "read",
      description: "One job: its trace, receipts, and for agent jobs the agent's events and patch summary (not the patch).",
      inputSchema: obj({ id: { type: "number" } }, ["id"]),
      call: async (a) => {
        const job = c.store.job(a.id);
        if (!job) throw new Error(`no job ${a.id}`);
        const result = job.kind === "agent" ? agentResult(c, a.id) : null;
        return {
          job,
          trace: c.store.traceOf(a.id),
          events: job.kind === "agent" ? c.store.agentEvents(a.id).filter((e) => e.kind !== "output").slice(-30) : undefined,
          result: result && { stat: result.stat, files: result.files, gates: result.gates, summary: result.summary },
        };
      },
    },
    {
      name: "messages",
      grant: "read",
      description: "The project room: recent messages from people and agents.",
      inputSchema: obj({ to: str("only messages to this subject, e.g. job:12") }),
      call: async (a) => c.store.messages(30, a.to),
    },
    {
      name: "message_post",
      grant: "message",
      description: "Post to the project room. Use `to` to attach it to a job (e.g. job:12).",
      inputSchema: obj({ body: str("the message"), to: str("subject, e.g. job:12") }, ["body"]),
      call: async (a) => c.store.postMessage(a.body, author, a.to),
    },
    {
      name: "note",
      grant: "note",
      description: "Write down a raw complaint or observation for triage (the same as `haystack note -m`); a person turns it into an item.",
      inputSchema: obj({ text: str("the complaint or observation, in your words") }, ["text"]),
      call: async (a) => {
        const { addNote } = await import("../../haystack/src/notes.ts");
        const { readHaystackConfig } = await import("../../../packages/protocol/src/index.ts");
        const { path, note } = await addNote(c.root, (await readHaystackConfig(c.root)).register ?? {}, String(a.text ?? ""), author);
        return { path, line: note.line, note };
      },
    },
    {
      name: "register_add",
      grant: "register",
      description: "Add an item to the register (edits the Markdown source). Use kind=friction for things that got in your way.",
      inputSchema: obj(
        { id: str("new unique id, e.g. NS-12"), what: str("one line"), kind: str("defect | requirement | direction | support | friction"), pri: str("P0-P3"), capability: str("area"), section: str("section heading, e.g. Defects"), initiative: str("initiative id"), needs: str("space-separated ids that must close first"), owner: str("agent | human") },
        ["id", "what"],
      ),
      call: async (a) => capability("register-add", clean(a), ["register:write"]),
    },
    {
      name: "register_set",
      grant: "register",
      description: "Change a register item's state.",
      inputSchema: obj({ id: str("item id"), state: str("open | active | held | closed") }, ["id", "state"]),
      call: async (a) => capability("register-set", clean(a), ["register:write"]),
    },
    {
      name: "dispatch_agent",
      grant: "dispatch",
      description: "Queue a coding agent job. A listening Haystack actor runs it in an isolated copy and returns a patch with gate results; a person applies it.",
      inputSchema: obj({ goal: str("what the agent should accomplish"), agent: str("agent profile, e.g. claude or codex") }, ["goal"]),
      call: async (a) => dispatchAgent(c, a.goal, { agent: a.agent ?? "claude", origin: `mcp:${author}` }),
    },
    {
      name: "dispatch_item",
      grant: "dispatch",
      description: "Queue a coding agent for a register item; the agent gets a brief built from the item, its initiative and its dependencies.",
      inputSchema: obj({ id: str("register item id"), agent: str("agent profile, e.g. claude or codex") }, ["id"]),
      call: async (a) => dispatchItem(c, a.id, { agent: a.agent ?? "claude", origin: `mcp:${author}` }),
    },
    {
      name: "cancel_job",
      grant: "dispatch",
      description: "Cancel a queued or running job.",
      inputSchema: obj({ id: { type: "number" } }, ["id"]),
      call: async (a) => cancelJob(c, a.id, author),
    },
  ];
}

export interface McpOptions {
  grants: Grant[];
  author: string;
  version: string;
  job?: number;
}

/** One MCP client's session: answers JSON-RPC messages whatever carries them (stdio, or HTTP at /mcp). Notifications get null. */
export function mcpSession(c: Coordinator, opts: McpOptions) {
  const available = tools(c, opts.author).filter((t) => opts.grants.includes(t.grant));
  const reply = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
  const fail = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

  const session = `mcp-${Bun.randomUUIDv7().slice(-12)}`;
  const job = opts.job ?? (Number(/job-(\d+)$/.exec(opts.author)?.[1]) || undefined);
  c.store.touchSession({ id: session, kind: "mcp", name: opts.author, job: job ?? null });

  async function handle(msg: { id?: unknown; method?: string; params?: any }): Promise<unknown> {
    const { id, method, params } = msg;
    if (id === undefined) return null; // notifications (initialized, cancelled) need no reply
    try {
      if (method === "initialize") {
        c.store.touchSession({ id: session, kind: "mcp", name: opts.author, client: params?.clientInfo ? `${params.clientInfo.name} ${params.clientInfo.version ?? ""}`.trim() : undefined });
        return reply(id, {
          protocolVersion: params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "needle", version: opts.version },
          instructions: `Space Needle for ${c.config.repository.id}. Start with orient. Grants: ${opts.grants.join(", ")}.`,
        });
      }
      if (method === "ping") return reply(id, {});
      if (method === "tools/list") return reply(id, { tools: available.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
      if (method === "tools/call") {
        c.store.touchSession({ id: session, kind: "mcp", name: opts.author, call: String(params?.name ?? "?") });
        const tool = available.find((t) => t.name === params?.name);
        if (!tool) return reply(id, { content: [{ type: "text", text: `no tool ${params?.name} under grants ${opts.grants.join(",")}` }], isError: true });
        try {
          const result = await tool.call(params?.arguments ?? {});
          return reply(id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
        } catch (e) {
          return reply(id, { content: [{ type: "text", text: (e as Error).message }], isError: true });
        }
      }
      return fail(id, -32601, `method not found: ${method}`);
    } catch (e) {
      return fail(id, -32603, (e as Error).message);
    }
  }
  return { handle, end: () => c.store.endSession(session) };
}

export async function serveMcp(c: Coordinator, opts: McpOptions) {
  const mcp = mcpSession(c, opts);
  const write = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of Bun.stdin.stream()) {
    buffered += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      if (!line) continue;
      let msg: { id?: unknown; method?: string; params?: any };
      try {
        msg = JSON.parse(line);
      } catch {
        write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
        continue;
      }
      const response = await mcp.handle(msg);
      if (response) write(response);
    }
  }
  mcp.end();
}
