// A minimal client for an OpenAI-compatible local server (LM Studio): chat, with an optional JSON schema
// and reasoning effort, and embeddings. Records what each call cost in time and tokens.

export const ENDPOINT = process.env.LM_ENDPOINT ?? "http://127.0.0.1:1234/v1";
export const MODEL = process.env.LM_MODEL ?? "openai/gpt-oss-20b";
export const EMBED = process.env.LM_EMBED ?? "text-embedding-nomic-embed-text-v1.5";

export interface ChatOptions {
  system?: string;
  user: string;
  /** A JSON schema the answer must match. With gpt-oss in LM Studio this also skips its reasoning. */
  schema?: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
  temperature?: number;
  maxTokens?: number;
}

export interface ChatResult {
  content: string;
  reasoning: string;
  ms: number;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  error?: string;
}

export async function chat(o: ChatOptions): Promise<ChatResult> {
  const started = performance.now();
  const body: Record<string, unknown> = {
    model: MODEL,
    messages: [...(o.system ? [{ role: "system", content: o.system }] : []), { role: "user", content: o.user }],
    temperature: o.temperature ?? 0,
    max_tokens: o.maxTokens ?? 4000,
  };
  if (o.schema) body.response_format = { type: "json_schema", json_schema: { name: "answer", strict: true, schema: o.schema } };
  if (o.effort) body.reasoning_effort = o.effort;
  try {
    const res = await fetch(`${ENDPOINT}/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const d = (await res.json()) as any;
    const m = d.choices?.[0]?.message ?? {};
    return {
      content: String(m.content ?? ""),
      reasoning: String(m.reasoning ?? m.reasoning_content ?? ""),
      ms: Math.round(performance.now() - started),
      promptTokens: d.usage?.prompt_tokens ?? 0,
      completionTokens: d.usage?.completion_tokens ?? 0,
      reasoningTokens: d.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
    };
  } catch (e) {
    return { content: "", reasoning: "", ms: Math.round(performance.now() - started), promptTokens: 0, completionTokens: 0, reasoningTokens: 0, error: (e as Error).message };
  }
}

export async function embed(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 64) {
    const res = await fetch(`${ENDPOINT}/embeddings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: EMBED, input: texts.slice(i, i + 64) }) });
    if (!res.ok) throw new Error(`embeddings HTTP ${res.status}`);
    const d = (await res.json()) as { data: { embedding: number[] }[] };
    out.push(...d.data.map((x) => x.embedding));
  }
  return out;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
