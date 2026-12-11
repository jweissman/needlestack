// Near-duplicate warnings for new words (NS-199): local embeddings (nomic-embed-text) and cosine, no chat model.
// A shortlist for the writer to merge or reword, never a verdict (docs/decisions/2026-12-02-local-models.md).
// NS-454: 0.82 flagged almost every add. Measured on this register (493 items, nomic): 1,229 pairs score 0.82 or more,
// 48 score 0.88 or more, 7 score 0.90 or more. 0.88 keeps the warning to a few pairs an add can actually act on.

import type { Item } from "./register.ts";

export const NEAR = 0.88;

export interface Embedder {
  endpoint: string;
  model: string;
}

/** Where embeddings come from: LM Studio by default; HAYSTACK_EMBED_ENDPOINT="" switches the warning off. */
export function embedderOf(env = process.env): Embedder | null {
  const endpoint = env.HAYSTACK_EMBED_ENDPOINT ?? env.HAYSTACK_MODEL_ENDPOINT ?? "http://127.0.0.1:1234/v1";
  return endpoint ? { endpoint, model: env.HAYSTACK_EMBED_MODEL ?? "text-embedding-nomic-embed-text-v1.5" } : null;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) (dot += a[i]! * b[i]!), (na += a[i]! * a[i]!), (nb += b[i]! * b[i]!);
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export type Nearby = { ok: true; near: { id: string; what: string; score: number }[] } | { ok: false; reason: string };

/** The three items most like TEXT at or above 0.88 cosine. Never throws: no model answering is a reason, not an error. */
export async function nearby(text: string, items: Item[], embedder: Embedder | null, fetcher: typeof fetch = fetch, o: { top?: number; at?: number } = {}): Promise<Nearby> {
  if (!embedder) return { ok: false, reason: "switched off (HAYSTACK_EMBED_ENDPOINT is empty)" };
  const pool = items.filter((i) => i.kind !== "initiative" && i.what.trim());
  if (!pool.length) return { ok: true, near: [] };
  try {
    const res = await fetcher(`${embedder.endpoint.replace(/\/$/, "")}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: embedder.model, input: [text, ...pool.map((i) => i.what)].map((t) => `clustering: ${t}`) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return { ok: false, reason: `${embedder.model} at ${embedder.endpoint}: HTTP ${res.status}` };
    const v = (((await res.json()) as { data?: { embedding: number[] }[] }).data ?? []).map((d) => d.embedding);
    if (v.length !== pool.length + 1) return { ok: false, reason: `${embedder.model} at ${embedder.endpoint}: ${v.length} embeddings for ${pool.length + 1} texts` };
    const near = pool
      .map((i, k) => ({ id: i.id, what: i.what, score: cosine(v[0]!, v[k + 1]!) }))
      .filter((n) => n.score >= (o.at ?? NEAR))
      .sort((a, b) => b.score - a.score)
      .slice(0, o.top ?? 3);
    return { ok: true, near };
  } catch (e) {
    return { ok: false, reason: `${embedder.model} at ${embedder.endpoint}: ${(e as Error).name === "TimeoutError" ? "timed out" : "unreachable"}` };
  }
}

/** What the writer reads: the look-alikes to merge with or write apart from, or why there was no look. */
export function nearbyLines(r: Nearby): string[] {
  // Switched off on purpose says nothing; a model that should answer and does not says so.
  if (!r.ok) return r.reason.startsWith("switched off") ? [] : [`no near-duplicate check: ${r.reason}`];
  if (!r.near.length) return [];
  return [
    `reads like ${r.near.length === 1 ? "an existing item" : `${r.near.length} existing items`}; merge into one, or write it so the difference shows:`,
    ...r.near.map((n) => `  ${n.score.toFixed(2)} ${n.id}: ${n.what.length > 100 ? `${n.what.slice(0, 99)}…` : n.what}`),
  ];
}
