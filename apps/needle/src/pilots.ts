// Pilots choose bounded operations; runners execute them. The same loop takes a
// deterministic pilot (tests), a local model (LM Studio, Ollama, llama.cpp — any
// OpenAI-compatible endpoint with tool calling), or later a frontier model.

import type { CapabilityAd, Receipt } from "../../../packages/protocol/src/index.ts";
import type { PilotConfig } from "./config.ts";

export type Decision =
  | { type: "run"; capability: string; inputs?: Record<string, string>; why?: string }
  | { type: "finish"; summary: string; outcome: "done" | "failed" }
  | { type: "ask"; question: string };

export interface Turn {
  decision: Decision;
  receipt?: Receipt;
  refused?: string;
  callId?: string;
}

export interface PilotView {
  project: string;
  revision: string;
  goal: string;
  kind: "task" | "ask";
  capabilities: CapabilityAd[];
  allowed: string[];
  messages: string[];
  history: Turn[];
}

export interface Pilot {
  name: string;
  next(view: PilotView): Promise<Decision>;
}

// ---------------------------------------------------------------------------
// Deterministic pilot

const STOP = new Set(["the", "and", "for", "with", "that", "this", "run", "check", "please", "whether", "are", "our", "all", "any", "what", "how"]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map((w) => w.replace(/(ies)$/, "y").replace(/s$/, ""));
}

export function score(goal: string, c: CapabilityAd): number {
  const want = new Set(words(goal));
  const name = words(c.name.replace(/^repo:/, ""));
  const desc = words(c.description ?? "");
  return name.filter((w) => want.has(w)).length * 3 + desc.filter((w) => want.has(w)).length;
}

export function summarize(r: Receipt): string {
  const o = r.outputs as Record<string, unknown>;
  const parts: string[] = [`${r.capability.name} ${r.status}`];
  if (Array.isArray(o.failures) && o.failures.length) parts.push(`${o.failures.length} failures: ${(o.failures as string[]).slice(0, 3).join("; ")}`);
  if (typeof o.count === "number") parts.push(`${o.count} items`);
  const tail = Array.isArray(o.tail) ? (o.tail as string[]).filter((l) => /pass|fail|error/i.test(l)).slice(-2) : [];
  if (tail.length) parts.push(tail.map((l) => l.trim()).join(", "));
  return parts.join(" — ");
}

/** Picks the best-matching capabilities by name and description, runs each once, then summarizes the receipts. */
export class DeterministicPilot implements Pilot {
  name = "pilot:test";

  async next(view: PilotView): Promise<Decision> {
    const ranked = view.capabilities
      .map((c) => ({ c, s: score(view.goal, c) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    if (!ranked.length) return { type: "ask", question: `No capability matches "${view.goal}". What should run?` };
    const top = ranked[0]!.s;
    const ran = new Set(view.history.map((t) => (t.decision.type === "run" ? t.decision.capability : "")));
    const next = ranked.find((x) => x.s === top && !ran.has(x.c.name));
    if (next) return { type: "run", capability: next.c.name, why: `best match for the goal (score ${top})` };
    const receipts = view.history.flatMap((t) => (t.receipt ? [t.receipt] : []));
    const ok = receipts.every((r) => r.status === "passed");
    return { type: "finish", outcome: ok ? "done" : "failed", summary: receipts.map(summarize).join("; ") };
  }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible tool-calling pilot

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

function receiptForModel(r: Receipt): string {
  const o = { ...(r.outputs as Record<string, unknown>) };
  if (Array.isArray(o.items)) o.items = (o.items as Record<string, unknown>[]).map(({ id, what, kind, state, pri, capability }) => ({ id, what, kind, state, pri, capability }));
  const text = JSON.stringify({ status: r.status, capability: r.capability.name, revision: r.revision, outputs: o });
  if (text.length <= 4000) return text;
  // Never cut silently: a model reading a cut list believes it is the whole list. Keep whole items, and say what is missing and how to narrow.
  if (Array.isArray(o.items)) {
    const all = o.items as unknown[];
    let n = all.length;
    const shown = () => JSON.stringify({ status: r.status, capability: r.capability.name, outputs: { ...o, items: all.slice(0, n), truncated: `showing ${n} of ${all.length} items; the rest are NOT shown. Call again with inputs (state, pri, kind, capability) to narrow.` } });
    while (n > 0 && shown().length > 4000) n--;
    return shown();
  }
  return `${text.slice(0, 4000)}… [truncated: ${text.length - 4000} more characters NOT shown]`;
}

export class ChatPilot implements Pilot {
  readonly name: string;

  constructor(
    private readonly config: PilotConfig & { endpoint: string; model: string },
    label = "local",
  ) {
    this.name = `pilot:${label}(${config.model})`;
  }

  tools(view: PilotView) {
    return [
      {
        type: "function",
        function: {
          name: "run_capability",
          description: "Run one named Haystack capability on the repository's runner and receive its receipt.",
          parameters: {
            type: "object",
            properties: {
              name: { type: "string", enum: view.capabilities.map((c) => c.name) },
              inputs: { type: "object", additionalProperties: { type: "string" }, description: "Optional string inputs" },
              why: { type: "string", description: "One sentence: why this capability now" },
            },
            required: ["name"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "finish",
          description: "End the job with a short summary that cites the receipts you received.",
          parameters: {
            type: "object",
            properties: { summary: { type: "string" }, outcome: { type: "string", enum: ["done", "failed"] } },
            required: ["summary", "outcome"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "ask_human",
          description: "Stop and ask a person when the goal needs a decision or authority you do not have.",
          parameters: { type: "object", properties: { question: { type: "string" } }, required: ["question"] },
        },
      },
    ];
  }

  messages(view: PilotView): ChatMessage[] {
    const caps = view.capabilities
      .map((c) => {
        const inputs = Object.entries(c.inputs ?? {}).map(
          ([k, s]) => `\n    input ${k}: ${s.description}${s.values ? ` (one of: ${s.values.join(", ")})` : ""}`,
        );
        return `- ${c.name}: ${c.description ?? ""} [needs: ${c.permissions.join(", ") || "nothing"}]${inputs.join("")}`;
      })
      .join("\n");
    const system = [
      `You are the pilot for a durable job in the repository ${view.project} at revision ${view.revision}.`,
      `You direct work only by calling tools. A runner executes named capabilities; you never run shell commands.`,
      `Capabilities:\n${caps}`,
      `Permissions granted for this job: ${view.allowed.join(", ")}. A capability needing anything else will be refused; ask_human instead.`,
      view.kind === "ask"
        ? `This is a read-only question. Gather evidence with capabilities, then call finish with the answer.`
        : `Accomplish the goal with as few capability runs as possible, then call finish.`,
      `In finish, state what each receipt showed. Mark anything you infer rather than observe as (inference).`,
      view.messages.length ? `Recent project messages:\n${view.messages.map((m) => `- ${m}`).join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const out: ChatMessage[] = [
      { role: "system", content: system },
      { role: "user", content: `Goal: ${view.goal}` },
    ];
    view.history.forEach((t, n) => {
      if (t.decision.type !== "run") return;
      const id = t.callId ?? `call_${n}`;
      out.push({
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id,
            type: "function",
            function: { name: "run_capability", arguments: JSON.stringify({ name: t.decision.capability, inputs: t.decision.inputs, why: t.decision.why }) },
          },
        ],
      });
      out.push({ role: "tool", tool_call_id: id, content: t.refused ? `REFUSED: ${t.refused}` : t.receipt ? receiptForModel(t.receipt) : "no receipt" });
    });
    return out;
  }

  async next(view: PilotView): Promise<Decision> {
    const res = await fetch(`${this.config.endpoint.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(process.env.NEEDLE_PILOT_KEY ? { authorization: `Bearer ${process.env.NEEDLE_PILOT_KEY}` } : {}) },
      body: JSON.stringify({ model: this.config.model, temperature: 0, messages: this.messages(view), tools: this.tools(view) }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) throw new Error(`pilot endpoint ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as { choices?: { message?: ChatMessage }[] };
    const message = body.choices?.[0]?.message;
    const call = message?.tool_calls?.[0] ?? leakedCall(message?.content ?? "");
    if (!call) {
      const text = stripChannelTokens(message?.content ?? "");
      if (text) return { type: "finish", outcome: "done", summary: text };
      throw new Error("pilot returned neither a tool call nor text");
    }
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(call.function.arguments || "{}");
    } catch {
      throw new Error(`pilot sent malformed arguments: ${call.function.arguments}`);
    }
    if (call.function.name === "run_capability")
      return { type: "run", capability: String(args.name), inputs: args.inputs as Record<string, string> | undefined, why: args.why as string | undefined };
    if (call.function.name === "finish")
      return { type: "finish", summary: String(args.summary ?? ""), outcome: args.outcome === "failed" ? "failed" : "done" };
    if (call.function.name === "ask_human") return { type: "ask", question: String(args.question ?? "") };
    throw new Error(`pilot called unknown tool ${call.function.name}`);
  }
}

/**
 * gpt-oss speaks the harmony format; when the server's parser misses a tool call, the call arrives as text:
 * `<|channel|>commentary to=functions.finish <|constrain|>json<|message|>{"summary":"…"}`. Read it back.
 */
export function leakedCall(text: string): { function: { name: string; arguments: string } } | undefined {
  const name = /(?:to=)?functions\.(\w+)/.exec(text)?.[1];
  const args = /<\|message\|>\s*(\{[\s\S]*\})\s*(?:<\|(?:call|end|return)\|>)?\s*$/.exec(text)?.[1];
  if (!name || !args) return undefined;
  try {
    JSON.parse(args);
  } catch {
    return undefined;
  }
  return { function: { name, arguments: args } };
}

/** Plain text with any leaked harmony control tokens removed (keeps what follows the last <|message|>). */
export function stripChannelTokens(text: string): string {
  const last = text.lastIndexOf("<|message|>");
  return (last >= 0 ? text.slice(last + "<|message|>".length) : text).replace(/<\|[a-z_]+\|>/g, "").trim();
}

export function makePilot(name: string, configs: Record<string, PilotConfig> | undefined): Pilot {
  const config = configs?.[name];
  if (name === "test" && !config) return new DeterministicPilot();
  if (!config) throw new Error(`no pilot "${name}" in Needlefile (have: ${Object.keys(configs ?? {}).join(", ") || "none"})`);
  if (config.kind === "deterministic") return new DeterministicPilot();
  if (config.kind === "local-model" || config.kind === "frontier-model") {
    const endpoint = process.env.NEEDLE_PILOT_ENDPOINT ?? config.endpoint;
    const model = process.env.NEEDLE_PILOT_MODEL ?? config.model;
    if (!endpoint || !model) throw new Error(`pilot "${name}" needs endpoint and model`);
    return new ChatPilot({ ...config, endpoint, model }, name);
  }
  throw new Error(`pilot kind ${config.kind} is not implemented yet`);
}

/** A plain completion: a short narrative over structured data. The caller labels it as inference. */
export async function narrate(name: string, configs: Record<string, PilotConfig> | undefined, data: unknown, ask: string): Promise<{ by: string; text: string }> {
  const config = configs?.[name];
  if (!config || (config.kind !== "local-model" && config.kind !== "frontier-model")) throw new Error(`pilot "${name}" is not a model pilot`);
  const endpoint = process.env.NEEDLE_PILOT_ENDPOINT ?? config.endpoint;
  const model = process.env.NEEDLE_PILOT_MODEL ?? config.model;
  if (!endpoint || !model) throw new Error(`pilot "${name}" needs endpoint and model`);
  const res = await fetch(`${endpoint.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(process.env.NEEDLE_PILOT_KEY ? { authorization: `Bearer ${process.env.NEEDLE_PILOT_KEY}` } : {}) },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        { role: "system", content: "You summarize software project data for its engineers. Use only facts present in the JSON. Name items by id. No preamble, no headings, no bullet lists." },
        { role: "user", content: `${ask}\n\n${JSON.stringify(data)}` },
      ],
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`pilot endpoint ${res.status}`);
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return { by: `pilot:${name}(${model})`, text: (body.choices?.[0]?.message?.content ?? "").trim() };
}
