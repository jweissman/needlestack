// hs repo nightly (NS-740): a view of two named questions and nothing else. It binds their values, puts their rows into words, and reads no file,
// no git and no database itself: `ask` is all it is given, and a test gives it one that answers from a list.

import type { Asked, Value } from "../../asking.ts";

/** Asks one named report. Undefined where hs keeps no history. */
export type AskReport = (name: string, params: Record<string, Value>) => Promise<Asked | undefined>;

interface SlowRed { verdict: "confirmed" | "cannot tell" | "run"; file: string; took_s: string; runs: string; commits: string; why: string }
interface Proves { spec: string; pin: string; claim: string; capability: string; items: string }

export async function nightly(ask: AskReport, params: Record<string, Value>) {
  const answer = await ask("slow-reds", params);
  if (!answer) return undefined;
  const rows = answer.rows as unknown as SlowRed[];
  const of = (verdict: SlowRed["verdict"]) => rows.filter((r) => r.verdict === verdict);
  const files = [...of("confirmed"), ...of("cannot tell")].map((r) => r.file);
  // What they prove is asked of this checkout as it is now, not as it was on those nights.
  const now = files.length ? await ask("proves-now", { files: JSON.stringify(files) }) : undefined;
  return { params, confirmed: of("confirmed"), cannot_tell: of("cannot tell"), runs: of("run"), proves_now: (now?.rows ?? []) as unknown as Proves[], notes: [...new Set([...answer.notes, ...(now?.notes ?? [])])] };
}

export type Nightly = NonNullable<Awaited<ReturnType<typeof nightly>>>;

export function renderNightly(n: Nightly): string {
  const { workflow, runs, seconds } = n.params;
  const out = [`${workflow}: spec files red and over ${seconds} s in each of its last ${runs} scheduled runs`];
  const seen = n.runs.map((r) => `  ${r.runs} at ${r.commits}${r.why ? ` · ${r.why}` : ""}`);
  out.push(...(seen.length ? seen : ["  no such runs are mirrored here"]));
  const blind = n.runs.length < Number(runs) || n.runs.some((r) => r.why);
  const proves = (file: string) => n.proves_now.filter((p) => p.spec === file).map((p) => `      proves now  ${p.capability}: ${p.claim}${p.items ? ` (open: ${p.items})` : ""}`);
  out.push(`confirmed   ${n.confirmed.length || `none${blind ? ", among what those runs show" : ""}`}`);
  for (const r of n.confirmed) out.push(`  ${r.file}  ${r.took_s} s`, ...proves(r.file));
  if (n.cannot_tell.length) out.push(`cannot tell ${n.cannot_tell.length}`);
  for (const r of n.cannot_tell) out.push(`  ${r.file}  ${r.took_s} s · ${r.why}`, ...proves(r.file));
  return [...out, ...n.notes.map((x) => `  · ${x}`)].join("\n");
}
