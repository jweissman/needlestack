// Near-duplicate warnings for new words (NS-199): local embeddings (nomic-embed-text) and cosine, no chat model.
// A shortlist for the writer to merge or reword, never a verdict (docs/decisions/2026-12-02-local-models.md).
// NS-454: 0.82 flagged almost every add. Measured on this register (493 items, nomic): 1,229 pairs score 0.82 or more,
// 48 score 0.88 or more, 7 score 0.90 or more. 0.88 keeps the warning to a few pairs an add can actually act on.

import type { Item } from "./register.ts";
import { haystackDir, localState } from "./state.ts";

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

/** Vectors already asked for, by text: a model gives the same one for the same text, alone or among others. */
export interface Vectors {
  get(texts: string[]): (number[] | undefined)[];
  put(texts: string[], vectors: number[][]): void;
}

/**
 * The vectors kept in this clone, some 3 KB for each text ever asked about. A register's texts seldom change, and asking for 80 of them again
 * was 830 ms of every `register add`, where the new one alone takes 10. Undefined where nothing may be kept (--pure); a file that cannot be
 * used keeps nothing, and the model is asked as before.
 */
export async function keptVectors(root: string, { endpoint, model }: Embedder): Promise<Vectors | undefined> {
  if (!haystackDir(root)) return undefined;
  const path = localState(root, "vectors.db");
  const { Database } = await import("bun:sqlite");
  const { mkdirSync } = await import("node:fs");
  const key = (text: string) => new Bun.CryptoHasher("sha256").update(JSON.stringify([endpoint, model, text])).digest("hex");
  const tried = <T>(how: { readonly: true } | { create: true }, work: (db: InstanceType<typeof Database>) => T): T | undefined => {
    try {
      using db = new Database(path, how);
      db.run("pragma busy_timeout = 500");
      return work(db);
    } catch {
      return undefined;
    }
  };
  return {
    get: (texts) =>
      tried({ readonly: true }, (db) => {
        const one = db.query<{ floats: Uint8Array }, [string]>("select floats from vector where key = ?");
        return texts.map((t) => { const got = one.get(key(t)); return got ? [...new Float32Array(got.floats.slice().buffer)] : undefined; });
      }) ?? texts.map(() => undefined),
    put: (texts, vectors) => {
      mkdirSync(haystackDir(root)!, { recursive: true });
      tried({ create: true }, (db) => {
        db.run("create table if not exists vector (key text primary key, floats blob not null) without rowid");
        const add = db.query("insert or replace into vector values (?, ?)");
        db.transaction(() => texts.forEach((t, i) => add.run(key(t), new Uint8Array(new Float32Array(vectors[i]!).buffer))))();
      });
    },
  };
}

export type Nearby = { ok: true; near: { id: string; what: string; score: number }[] } | { ok: false; reason: string };

/** The three items most like TEXT at or above 0.88 cosine. Never throws: no model answering is a reason, not an error. */
export async function nearby(text: string, items: Item[], embedder: Embedder | null, fetcher: typeof fetch = fetch, o: { top?: number; at?: number; kept?: Vectors } = {}): Promise<Nearby> {
  if (!embedder) return { ok: false, reason: "switched off (HAYSTACK_EMBED_ENDPOINT is empty)" };
  const pool = items.filter((i) => i.kind !== "initiative" && i.what.trim());
  if (!pool.length) return { ok: true, near: [] };
  const failed = (why: string): Nearby => ({ ok: false, reason: `${embedder.model} at ${embedder.endpoint}: ${why}` });
  const ask = async (texts: string[]): Promise<number[][] | string> => {
    const res = await fetcher(`${embedder.endpoint.replace(/\/$/, "")}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: embedder.model, input: texts.map((t) => `clustering: ${t}`) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return `HTTP ${res.status}`;
    const v = (((await res.json()) as { data?: { embedding: number[] }[] }).data ?? []).map((d) => d.embedding);
    return v.length === texts.length ? v : `${v.length} embeddings for ${texts.length} texts`;
  };
  try {
    const whats = pool.map((i) => i.what);
    const had = o.kept?.get(whats) ?? whats.map(() => undefined);
    // The new text is always asked for: that the model answers, and how long its vectors are, is so today.
    let lacking = whats.filter((_, k) => !had[k]);
    let asked = await ask([text, ...lacking]);
    if (typeof asked === "string") return failed(asked);
    const size = asked[0]!.length;
    // Another model under the same name: what was kept cannot be compared with its vectors, so all are asked for again.
    if (had.some((v) => v && v.length !== size)) {
      had.fill(undefined);
      lacking = whats;
      asked = await ask([text, ...lacking]);
      if (typeof asked === "string") return failed(asked);
    }
    const [mine, ...fresh] = asked;
    if (lacking.length) o.kept?.put(lacking, fresh);
    const next = fresh.values();
    const vectors = had.map((v) => v ?? next.next().value!);
    const near = pool
      .map((i, k) => ({ id: i.id, what: i.what, score: cosine(mine!, vectors[k]!) }))
      .filter((n) => n.score >= (o.at ?? NEAR))
      .sort((a, b) => b.score - a.score)
      .slice(0, o.top ?? 3);
    return { ok: true, near };
  } catch (e) {
    return failed((e as Error).name === "TimeoutError" ? "timed out" : "unreachable");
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
