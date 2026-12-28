// haystack mcp: Haystack as an MCP server over stdio, so an agent harness
// (Claude Code, Codex, ...) can read the register, see the work in order and
// run the repository's capabilities without a coordinator. What a client may do is fixed
// when the server starts (--grant), not negotiated by the client.
//
// Grants:
//   read      capabilities, register_list, register_show, plan (old name for next), punchlist, stats, landing_queue, run_capability (of what is declared to only read),
//             and a tool for each command in the registry that only reads: next, decide, release, atlas, ... (mcp-registry.ts, NS-340)
//   register  register_add and register_set (run_capability may run them too): edit the register's files here; nothing is committed
//   landing   landing_enqueue: put changes in the landing queue. Never with an approval of a config change: that is a person's
//   note      note: write raw intake to the notes file, as `hs note -m` does (NS-165); nothing else is reachable

import { catalog, effectsUncovered, resolve } from "./capabilities.ts";
import { execute } from "./execute.ts";
import type { RunContext } from "./run-context.ts";
import { inputLines } from "./input-lines.ts";
import { plan } from "./plan.ts";
import { sprintLift } from "./sprint.ts";
import { asReported } from "./effective.ts";
import { readRegister } from "./register.ts";
import { select } from "./register-item.ts";
import { loadHandlers } from "./handlers.ts";
import { answerOf, FULL, registryTools } from "./mcp-registry.ts";
import { sealed } from "./observation.ts";
import { noteInvocation } from "./invocations.ts";
import type { Registry } from "./commands/registry.ts";

/** The registry's read commands become tools only when the caller passes the registry (hs mcp passes Call.commands). */
export interface McpOptions {
  grants: Grant[];
  version: string;
  commands?: Registry;
  /** Makes the context a call is answered from (NS-707): a session outlives the commit and the .haystack it started with. */
  context?: () => Promise<RunContext>;
  /** The .haystack this session is held to, where an earlier server of it started this one; else the one `ctx` read. */
  held?: string;
  /** Where a notification goes: a long call says it is under way. */
  notify?: (message: unknown) => unknown;
  /** How to start again once the running code has changed (mcp-relay.ts); without it a server answers for itself. */
  restart?: Omit<Restart, "held">;
}

const digest = (text = "") => String(Bun.hash(text));

// Capabilities and gate rules above core register themselves before anything is dispatched (NS-308).
loadHandlers();

export const GRANTS = ["read", "register", "landing", "note"] as const;
export type Grant = (typeof GRANTS)[number];

const READ_ONLY = ["repository:read"];
/** The tools that run or change something here. A note is only words. */
const DOES = new Set(["run_capability", "check", "register_add", "register_set", "landing_enqueue"]);

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  call(args: Record<string, any>, full?: boolean): Promise<unknown>;
  noted?(args: Record<string, any>): string;
}

const str = (description: string) => ({ type: "string", description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: { ...properties, ...FULL }, required, additionalProperties: false });

/**
 * The short form (NS-164): lists cut to their first `items`, with a line saying how many more and how to get them;
 * long strings clipped; a verify receipt's per-pin observations replaced by its tally.
 */
export function shorten(value: unknown, items = 10, chars = 400, depth = 0, deepest = 99): unknown {
  if (typeof value === "string") return value.length > chars ? `${value.slice(0, chars - 1)}…` : value;
  if (depth >= deepest && value && typeof value === "object") {
    // What it is called, where it has a name: that is what a narrower question takes.
    const { id, name } = value as { id?: unknown; name?: unknown };
    return typeof (id ?? name) === "string" ? (id ?? name) : `… ${Object.keys(value).length} ${Array.isArray(value) ? "entries" : "fields"}`;
  }
  if (Array.isArray(value)) {
    const head = value.slice(0, items).map((v) => shorten(v, items, chars, depth + 1, deepest));
    return value.length > items ? [...head, `… and ${value.length - items} more (full: true lists them all)`] : head;
  }
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    // An evidence envelope: its verdicts say what held; its observations (one per pin) are the bulk.
    if (Array.isArray(o.observations) && Array.isArray(o.verdicts)) {
      const { observations, ...rest } = o;
      const by: Record<string, number> = {};
      for (const ob of observations as { execution?: string }[]) by[ob.execution ?? "?"] = (by[ob.execution ?? "?"] ?? 0) + 1;
      return { ...(shorten(rest, items, chars, depth, deepest) as object), observations: `${observations.length} (${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(", ")}); full: true lists them` };
    }
    // What the caller asked for by name is never cut: grep's matches are every matching line.
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "output_matches" ? v : shorten(v, items, chars, depth + 1, deepest)]));
  }
  return value;
}

/** What a short answer may cost: some 2,000 tokens. */
const BUDGET = 9000;
/** Ever harder cuts, as [entries of a list, characters of a text, levels]: the first that fits the budget is the answer. */
const CUTS = [[10, 400, 99], [10, 200, 99], [6, 160, 99], [4, 120, 6], [3, 100, 5], [2, 80, 4], [1, 60, 3]] as const;

/** The short answer as text, within the budget; one cut further than usual says so, and how to get the rest. */
export function fit(value: unknown): string {
  let text = "";
  for (const [i, [items, chars, deepest]] of CUTS.entries()) {
    const short = shorten(value, items, chars, 0, deepest);
    const cut = i ? `cut to fit: at most ${items} of each list and ${chars} characters of each text${deepest < 99 ? `, ${deepest} levels deep` : ""}; full: true gives all ${JSON.stringify(value).length} characters, or ask something narrower` : undefined;
    text = JSON.stringify(!cut ? short : Array.isArray(short) ? [...short, cut] : { cut, ...(short as object) });
    if (text.length <= BUDGET) break;
  }
  return text;
}

/**
 * What is wrong with a tool's arguments by its own schema, or nothing. A name it does not take was passed over, so a misspelt filter
 * answered with everything; a missing one was read as "undefined"; a number that is none, as NaN.
 */
function misasked(tool: Tool, args: Record<string, unknown>): string | undefined {
  const { properties, required } = tool.inputSchema as { properties: Record<string, { type?: unknown }>; required?: string[] };
  // A command's tool (it takes `args`) words its own refusals.
  const unknown = "args" in properties ? [] : Object.keys(args).filter((k) => !(k in properties));
  if (unknown.length) return `${tool.name} does not take ${unknown.join(", ")} here`;
  const missing = (required ?? []).filter((k) => args[k] === undefined);
  if (missing.length) return `${tool.name} needs ${missing.join(", ")}`;
  const bad = Object.keys(args).find((k) => properties[k]?.type === "number" && !(Number(args[k]) > 0));
  return bad && `${tool.name}: ${bad} wants a number above 0, not ${JSON.stringify(args[bad])}`;
}

const runId = () => `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** The tools that read: every server has them. */
function readTools(ctx: RunContext): Tool[] {
  const items = async () => readRegister(ctx.root, ctx.config.register);
  return [
    {
      name: "capabilities",
      description: "What hs can run here by name: every task, its own and the repository's, with its permissions and inputs.",
      inputSchema: obj({}),
      call: async () => catalog(ctx.config).map(({ name, description, permissions, inputs }) => ({ name, description, permissions, inputs })),
    },
    {
      name: "register_list",
      description: "Register items, optionally filtered, with any faults in the register.",
      inputSchema: obj({ state: str("e.g. open, closed"), kind: str("e.g. defect, requirement"), pri: str("e.g. P1"), capability: str("capability tag") }),
      call: async (a) => {
        const facts = await items();
        return { items: select(asReported(facts.items), a), faults: facts.faults };
      },
    },
    {
      name: "register_show",
      description: "One register item, with where it is written.",
      inputSchema: obj({ id: str("register item id") }, ["id"]),
      call: async (a) => {
        const item = (await items()).items.find((i) => i.id === a.id);
        if (!item) throw new Error(`no item ${a.id}`);
        return item;
      },
    },
    {
      name: "plan",
      description: "Old name for next, kept for one release; it answers as it always did. The work in order: initiatives with progress, ready items with reasons and score, blocked items (on what), and the next best items.",
      inputSchema: obj({}),
      call: async () => {
        const facts = await items();
        const p = plan(facts.items, undefined, sprintLift(ctx.root, ctx.config));
        const slim = (x: { item: { id: string; what: string } }) => ({ ...x, item: { id: x.item.id, what: x.item.what } });
        return { faults: facts.faults, initiatives: p.initiatives, next: p.next.slice(0, 8).map(slim), blocked: p.blocked.map(slim) };
      },
    },
    {
      name: "punchlist",
      description: "Open defects in work order: P0s first, then severity × impact, with sources.",
      inputSchema: obj({ kind: str("item kind to list (default from .haystack, else defect)") }),
      call: async (a) => {
        const { readAtlas } = await import("./facts.ts");
        const { punchlist } = await import("./punchlist.ts");
        const facts = await items();
        return punchlist(facts.items, { kinds: a.kind ? [a.kind] : ctx.config.punchlist?.kinds, atlas: (await readAtlas(ctx.root, ctx.config, facts.items)).atlas });
      },
    },
    {
      name: "attention",
      description: "What needs a person now, what is ready to take and what just landed, each with its reason and the command that opens it. With changes: only what changed since that name last asked (new P0 or P1 work, a landing to approve, trunk red, a held queue entry, a gate's word), and an empty list when nothing did.",
      inputSchema: obj({ changes: str("a name of your own; what it has been told is kept in this clone's local state") }),
      call: async (a) => {
        const { gatherAttention, gatherChanges } = await import("./attention.ts");
        return a.changes ? { name: a.changes, changes: await gatherChanges(ctx, String(a.changes)) } : gatherAttention(ctx);
      },
    },
    {
      name: "stats",
      description: "The project report: register counts and flow from git history, initiatives, blockers, next best, last known gates and ratchets, recent activity.",
      inputSchema: obj({ days: { type: "number", description: "window in days (default 7)" } }),
      call: async (a) => (await import("./stats.ts")).stats(ctx, { windowDays: a.days }),
    },
    {
      name: "landing_queue",
      description: "The landing queue, read only: changes waiting to land in order, each with id, state, exact SHAs, tags, reason and age, and any faults in the log. Enqueueing, holding and landing are not reachable from here.",
      inputSchema: obj({ all: { type: "boolean", description: "include the entries that are over: landed, retired, or failed and replaced by a later one" } }),
      call: async (a) => {
        const { readQueue, waitingItems } = await import("./landing-queue.ts");
        const q = readQueue(ctx.root);
        return a.all ? q : { ...q, items: waitingItems(q) };
      },
    },
  ];
}

/** The tools that write something, each only behind the grant that names it. */
function grantedTools(ctx: RunContext, grants: Grant[]): Tool[] {
  return [
    // NS-165: raw intake for a person to triage, behind its own grant; it is a named tool, not a way to run anything.
    ...(grants.includes("note")
      ? [{
          name: "note",
          description: "Write down a raw complaint or observation for triage (the same as `hs note -m`); a person turns it into an item.",
          inputSchema: obj({ text: str("the complaint or observation, in your words") }, ["text"]),
          call: async (a: Record<string, any>) => {
            const { addNote } = await import("./notes.ts");
            const { userInfo } = await import("node:os");
            const { path, note } = await addNote(ctx.root, ctx.config.register ?? {}, String(a.text ?? ""), userInfo().username);
            return { path, line: note.line, note };
          },
        }]
      : []),
    // NS-366: the two edits of the register by name, their inputs spelled out, on the same path and receipt as run_capability.
    ...(grants.includes("register") ? ["register-add", "register-set"] : []).map((name) => {
      const c = resolve(ctx.config, name)!;
      return {
        name: name.replace("-", "_"),
        description: `${c.description}. Edits the files here and commits nothing; the receipt says what was done.`,
        inputSchema: obj(Object.fromEntries(Object.entries(c.inputs).map(([k, i]) => [k, { ...str(i.description), ...(i.values ? { enum: i.values } : {}) }])), name === "register-add" ? ["id", "what"] : ["id", "state"]),
        call: async (a: Record<string, any>) => execute(ctx, { run: runId(), capability: name, inputs: a, origin: "mcp" }, () => {}),
      };
    }),
    ...(grants.includes("landing")
      ? [{
          name: "landing_enqueue",
          description: "Put branches or commits in the landing queue, in this order, for `hs landing run` to gate and land. It lands nothing itself, and cannot approve a change to the gates' configuration.",
          inputSchema: obj({ refs: { type: "array", items: { type: "string" }, description: "branches or commits" }, batch: { type: "boolean", description: "gate and land them as one" }, reason: str("why, for whoever reads the queue") }, ["refs"]),
          call: async (a: Record<string, any>) => {
            const { enqueue } = await import("./landing-queue.ts");
            return enqueue(ctx.root, ((a.refs ?? []) as unknown[]).map(String), { batch: a.batch === true, reason: a.reason, trunk: ctx.config.land?.trunk, apply: true });
          },
        }]
      : []),
  ];
}

/** The capability by this name, if what it declares needs no more than the grants allow; else why not. */
function mayRun(ctx: RunContext, grants: Grant[], name: string) {
  const allowed = [...READ_ONLY, ...(grants.includes("register") ? ["register:write"] : [])];
  const c = resolve(ctx.config, name);
  if (!c) throw new Error(`no task by the name ${name}: the capabilities tool lists them`);
  // "unknown" (NS-359) is reached by no grant; only a person at the terminal runs such a task.
  const missing = c.permissions.filter((p) => p === "unknown" || !allowed.includes(p));
  if (missing.includes("unknown")) throw new Error(`${c.name} has permissions that are unknown: nothing proves what it does, and no grant reaches it; a person declares its permissions in .haystack (permissions = [...]) or runs it from the terminal`);
  if (missing.length) throw new Error(`${c.name} needs ${missing.join(", ")}; this server was started with --grant ${grants.join(",")}`);
  // NS-360: a task's declared effects must each be covered by a grant; permissions alone keep their meaning.
  const exceeding = effectsUncovered(c.effects, allowed);
  if (exceeding.length) throw new Error(`${c.name} declares effects ${exceeding.join(", ")} that no grant on this server covers (--grant ${grants.join(",")}); a person runs it from the terminal`);
  return c;
}

/** hs check, under run_capability's rule for what it starts: the specs the map names are the repository's tests, so repo:test must be allowed. */
function checkTool(ctx: RunContext, grants: Grant[], commands: Registry): Tool {
  return {
    name: "check",
    description: "Is what the feature map promises true (hs check): runs the specs its pins name and says by capability which hold. Give changed, or about. all: true instead also runs verify and the repository's own check task, which may run the whole test suite (minutes).",
    inputSchema: obj({ about: str("an item, a capability or a part of the map: its specs alone"), changed: { type: "boolean", description: "the specs your change can reach" }, within: { type: "number", description: "seconds: the specs that fit" }, all: { type: "boolean", description: "everything, verify included: minutes" } }),
    call: async (a) => {
      const whole = !a.about && !a.changed;
      // Never by leaving something out: a bare call would sit in the suite for minutes.
      if (whole && !a.all) throw new Error("check needs changed: true or about: NAME; all: true runs everything, verify and so perhaps the whole test suite (minutes)");
      if (!ctx.config.support?.test) throw new Error("check runs this repository's tests, and .haystack declares no [support.test] to say what that may do; a person runs hs check");
      for (const name of [...(whole ? ["verify", ...(ctx.config.support.check ? ["repo:check"] : [])] : []), "repo:test"]) mayRun(ctx, grants, name);
      if (String(a.about ?? "").startsWith("-")) throw new Error("about is a name, not a flag");
      const flags = [...(a.changed ? ["--changed"] : []), ...(a.within === undefined ? [] : ["--within", String(a.within)])];
      return answerOf(commands, commands.find("check")!, ["check", ...(a.about ? [String(a.about)] : [])], flags, ctx);
    },
  };
}

/** The tool that runs a capability by name, under mayRun's rule. */
function runTool(ctx: RunContext, grants: Grant[]): Tool {
  const allowed = [...READ_ONLY, ...(grants.includes("register") ? ["register:write"] : [])];
  return {
    name: "run_capability",
    description: `Run a named Haystack capability (e.g. verify, pins, ratchets, repo:test, repo:check) that is declared to need no more than ${allowed.join(", ")} (declared, not enforced: a task's own command is not confined). verify and gate run what they require, which may be the whole test suite (minutes): for a quick answer use pins, ratchets or check with changed. Returns the receipt and the last 40 output lines; grep returns every matching line too (e.g. grep "\\(skip\\)|\\(todo\\)" on repo:test names the skipped tests).`,
    inputSchema: obj({ name: str("capability name"), inputs: { type: "object", additionalProperties: { type: "string" } }, grep: str("regular expression; every matching output line is returned as output_matches (at most 500)") }, ["name"]),
    call: async (a) => {
      const c = mayRun(ctx, grants, a.name);
      let pattern: RegExp | undefined;
      try {
        pattern = a.grep ? new RegExp(a.grep) : undefined;
      } catch (e) {
        throw new Error(`grep is not a regular expression: ${(e as Error).message}`);
      }
      const tail: string[] = [];
      const matches: string[] = [];
      // As hs ratchets and hs measure: a look at the numbers starts no suite to read one from.
      const how = c.name === "ratchets" || c.name === "measure" ? { ...ctx, still: true } : ctx;
      const receipt = await execute(how, { run: runId(), capability: c.name, inputs: a.inputs ?? {}, origin: "mcp" }, (e) => {
        if (e.kind !== "output" || e.message === undefined) return;
        tail.push(e.message), tail.length > 40 && tail.shift();
        if (pattern?.test(e.message) && matches.length < 500) matches.push(e.message);
      });
      return { ...receipt, output_tail: tail, ...(pattern && { output_matches: matches }) };
    },
  };
}

function tools(ctx: RunContext, grants: Grant[], commands?: Registry): Tool[] {
  const own = [...readTools(ctx), ...grantedTools(ctx, grants)];
  const run = [...(commands ? [checkTool(ctx, grants, commands)] : []), runTool(ctx, grants)];
  // The registry's read commands come next; a name a tool above already holds keeps that tool (NS-340).
  return [...own, ...(commands ? registryTools(ctx, commands, new Set([...own, ...run].map((t) => t.name))) : []), ...run];
}

/** One MCP client's session: answers JSON-RPC messages; notifications get null. */
export function mcpSession(ctx: RunContext, opts: McpOptions) {
  const available = tools(ctx, opts.grants, opts.commands);
  const held = opts.held ?? digest(ctx.configText);
  const reply = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
  const fail = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

  /**
   * The tool as of now. Every call reads the revision and the configuration again, so a receipt names the commit it judged.
   * What the session may do stays what it was when a person started it: once .haystack differs, the tools only read, and start
   * no provider, or an agent could write itself a command and run it.
   */
  const current = async (name: string): Promise<Tool | undefined> => {
    const now = await opts.context?.();
    if (!now) return available.find((t) => t.name === name);
    const same = digest(now.configText) === held;
    const tool = tools(same ? now : sealed(now), opts.grants, opts.commands).find((t) => t.name === name);
    if (tool && !same && DOES.has(name)) return { ...tool, call: async () => { throw new Error(`.haystack changed since this server started, and what it may do was settled then: restart it to use ${name}`); } };
    return tool;
  };

  return async function handle(msg: { id?: unknown; method?: string; params?: any }): Promise<unknown> {
    const { id, method, params } = msg;
    if (id === undefined) return null;
    if (method === "initialize")
      return reply(id, {
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: "haystack", version: opts.version },
        instructions: `Haystack for this repository. Start with next for what to do, then context for the brief on an item, a path or some words; assess says what your change affects; run_capability runs checks. Grants: ${opts.grants.join(", ")}.`,
      });
    if (method === "ping") return reply(id, {});
    if (method === "tools/list") return reply(id, { tools: available.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    if (method === "tools/call") {
      const tool = await current(String(params?.name)).catch((e: Error) => e);
      if (tool instanceof Error) return reply(id, { content: [{ type: "text", text: tool.message }], isError: true });
      if (!tool) return reply(id, { content: [{ type: "text", text: `no tool ${params?.name}` }], isError: true });
      // Where the client asked to hear of progress: what a tool starts here can take minutes, and silence reads as a hang.
      const token = params?._meta?.progressToken;
      let progress = 0;
      const under = () => opts.notify?.({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: ++progress, message: `${tool.name} is under way; checks and tests can take minutes` } });
      const beat = token !== undefined && DOES.has(tool.name) ? (under(), setInterval(under, 5000)) : undefined;
      const { full, ...args } = (params?.arguments ?? {}) as { full?: boolean };
      // Use is counted as a command's is (NS-401): the tool, its verb and the names of what was given, never what was said.
      const from = performance.now();
      const note = (code: number) => {
        const flags = Object.keys(params?.arguments ?? {}).filter((k) => k !== "args" && k in (tool.inputSchema.properties as object)).sort().join(" ");
        noteInvocation(ctx.root, { command: tool.noted?.(args) ?? tool.name, flags, answered: "mcp" }, performance.now() - from, code);
      };
      try {
        const wrong = misasked(tool, args);
        if (wrong) throw new Error(wrong);
        const result = await tool.call(args, full);
        note(0);
        return reply(id, { content: [{ type: "text", text: full ? JSON.stringify(result) : fit(result) }] });
      } catch (e) {
        note(2);
        return reply(id, { content: [{ type: "text", text: (e as Error).message }], isError: true });
      } finally {
        clearInterval(beat);
      }
    }
    return fail(id, -32601, `method not found: ${method}`);
  };
}

// A server that outlives its code (NS-312): old modules in memory and new files loaded beside them answer "Export named ... not found", or
// judge wrongly. So once what `hs mcp` was started from has changed, it answers no more itself: it starts a fresh `hs mcp` with the same
// grants as a child, held to the .haystack this one was started with, and relays. One level only: the child never starts another.

export interface Message { id?: unknown; method?: string; params?: any }

export interface Restart {
  /** Starts this hs again as a server, with the same grants. */
  argv: string[];
  /** The digest of the .haystack the first server was started with. */
  held: string;
  /** What the running code was started from (self.ts builtFrom). */
  stamp: () => string;
}

async function start(how: Restart, from: string, init: unknown, write: (m: unknown) => unknown) {
  const p = Bun.spawn(how.argv, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, HS_MCP_HELD: how.held } });
  let said = "";
  const drained = (async () => { for await (const c of p.stderr) said = (said + new TextDecoder().decode(c)).slice(-600); })();
  const lines = inputLines(p.stdout);
  const ask = async (msg: Message): Promise<any> => {
    try {
      p.stdin.write(`${JSON.stringify(msg)}\n`);
      await p.stdin.flush();
      for (let next = await lines.next(); !next.done; next = await lines.next()) {
        const m = JSON.parse(next.value) as Message;
        if (m.id === msg.id) return m;
        write(m); // its progress
      }
    } catch {}
    p.kill();
    await Promise.all([p.exited, drained]);
    throw new Error(said.trim() || `it exited with ${p.exitCode}`);
  };
  await ask({ jsonrpc: "2.0", id: "relay", method: "initialize", params: init } as Message);
  return { from, ask, alive: () => p.exitCode === null, stop: () => (p.stdin.end(), p.exited) };
}

/** `local` until the code changes, then the child. `rereadable`: may be asked again when the code changed while it was being answered. */
export function relaying(local: (m: Message) => Promise<unknown>, write: (m: unknown) => unknown, how: Restart, rereadable: (m: Message) => boolean) {
  const mine = how.stamp();
  let stale = false;
  let init: unknown;
  let child: Awaited<ReturnType<typeof start>> | undefined;
  const through = async (msg: Message, now: string): Promise<unknown> => {
    let started = false;
    try {
      if (!child?.alive() || child.from !== now) {
        await child?.stop();
        child = undefined;
        child = await start(how, now, init, write);
        write({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      }
      started = true;
      return await child.ask(msg);
    } catch (e) {
      child = undefined;
      const text = `hs's own code changed since this server started, and ${started ? "the new server stopped while answering (what it was doing may be half done)" : "the new server does not start"}; the next call tries again.\n${(e as Error).message}`;
      return msg.method === "tools/call" ? { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }], isError: true } } : { jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: text } };
    }
  };
  const handle = async (msg: Message): Promise<unknown> => {
    if (msg.method === "initialize") init = msg.params;
    if (msg.id === undefined || !msg.method?.startsWith("tools/")) return local(msg);
    for (let again = false; ; again = true) {
      const now = how.stamp();
      stale ||= now !== mine;
      const answer = stale ? await through(msg, now) : await local(msg);
      if (again || !rereadable(msg) || how.stamp() === now) return answer;
    }
  };
  return { handle, close: async () => void (await child?.stop()) };
}

export async function serveMcp(ctx: RunContext, opts: McpOptions, input: ReadableStream<Uint8Array> = Bun.stdin.stream(), write?: (m: unknown) => unknown) {
  // Bound now: a command run in this process has its stdout captured, and what the server says is not part of it.
  const out = process.stdout.write.bind(process.stdout);
  write ??= (m) => out(`${JSON.stringify(m)}\n`);
  const session = mcpSession(ctx, { ...opts, notify: write });
  // Asked again, these say the same and change nothing.
  const rereadable = (m: Message) => !DOES.has(m.params?.name) && !["note", "attention"].includes(m.params?.name);
  const relay = opts.restart && relaying(session, write, { ...opts.restart, held: opts.held ?? digest(ctx.configText) }, rereadable);
  const handle = relay?.handle ?? session;
  const answer = async (line: string) => {
    let msg: Message;
    try {
      msg = JSON.parse(line);
    } catch {
      return void write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
    const response = await handle(msg);
    if (response) write(response);
  };
  for await (const line of inputLines(input)) await answer(line);
  await relay?.close();
}
