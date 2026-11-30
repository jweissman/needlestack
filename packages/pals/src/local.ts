// Finding a local model. Pals talk through one by default: LM Studio, Ollama,
// or any OpenAI-compatible endpoint that answers GET /models. Nothing here
// sends a prompt; it only asks which models an endpoint serves.

import type { Pals } from "./pals.ts";

/** Where pals look when nothing says otherwise: LM Studio, then Ollama. PALS_ENDPOINTS (comma-separated, may be empty) replaces the list. */
export function candidates(): string[] {
  const env = process.env.PALS_ENDPOINTS;
  if (env !== undefined) return env.split(",").map((s) => s.trim()).filter(Boolean);
  return ["http://127.0.0.1:1234/v1", "http://127.0.0.1:11434/v1"];
}

export interface Probe {
  endpoint: string;
  ok: boolean;
  models: string[];
  error?: string;
}

/** Asks an endpoint which models it serves. Never throws. */
export async function probe(endpoint: string, key = process.env.PALS_MODEL_KEY): Promise<Probe> {
  try {
    const res = await fetch(`${endpoint.replace(/\/$/, "")}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { endpoint, ok: false, models: [], error: `HTTP ${res.status}` };
    const models = (((await res.json()) as { data?: { id?: string }[] }).data ?? []).map((m) => m.id).filter((id): id is string => !!id);
    return { endpoint, ok: true, models };
  } catch (e) {
    return { endpoint, ok: false, models: [], error: (e as Error).name === "TimeoutError" ? "timed out" : "unreachable" };
  }
}

/** The model a new pal should use from what an endpoint serves: the preferred one if served, else the first chat model. */
export function pickModel(models: string[], preferred?: string): string | undefined {
  if (preferred && models.includes(preferred)) return preferred;
  return models.find((m) => !/embed/i.test(m));
}

/** The first reachable endpoint with a chat model, trying the configured default first. */
export async function discover(pals: Pals): Promise<{ endpoint: string; model: string } | null> {
  const d = pals.defaults();
  for (const endpoint of [...new Set([d.endpoint, ...candidates()].filter((e): e is string => !!e))]) {
    const p = await probe(endpoint);
    const model = p.ok ? pickModel(p.models, d.model) : undefined;
    if (model) return { endpoint, model };
  }
  return null;
}

export interface Doctor {
  endpoints: Probe[];
  pals: { name: string; emoji: string; voice: string; endpoint?: string; model?: string; ok: boolean | null; note: string }[];
}

/** Which endpoints answer and which models they serve, and whether each pal's model is among them. */
export async function doctor(pals: Pals): Promise<Doctor> {
  const d = pals.defaults();
  const all = pals.list();
  const urls = [...new Set([d.endpoint, ...candidates(), ...all.map((p) => p.endpoint)].filter((e): e is string => !!e))];
  const endpoints = await Promise.all(urls.map((u) => probe(u)));
  const at = new Map(endpoints.map((p) => [p.endpoint, p]));
  return {
    endpoints,
    pals: all.map((p) => {
      const base = { name: p.name, emoji: p.emoji, voice: p.voice };
      if (p.voice === "claude") return { ...base, model: p.model ?? "claude-opus-5-5", ok: null, note: "the Anthropic API (not probed)" };
      if (p.voice !== "model") return { ...base, ok: true, note: "needs no model" };
      const endpoint = p.endpoint ?? d.endpoint;
      const model = p.model ?? d.model;
      const probe = endpoint ? at.get(endpoint) : undefined;
      if (!endpoint || !model) return { ...base, endpoint, model, ok: false, note: "no endpoint/model (set [defaults] in pals.toml)" };
      if (!probe?.ok) return { ...base, endpoint, model, ok: false, note: `${endpoint} is ${probe?.error ?? "unreachable"}` };
      if (!probe.models.includes(model)) return { ...base, endpoint, model, ok: false, note: `${endpoint} does not serve ${model}` };
      return { ...base, endpoint, model, ok: true, note: "reachable" };
    }),
  };
}
