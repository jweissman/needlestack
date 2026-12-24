// hs repo nightly (NS-740): the plan `nightly` in words. A view reads no file, no git and no database: `ask` is all it is given, and a test gives
// it one that answers from a list. [boundary.views] in .haystack holds every file of this folder to that.

import { said, type AskPlan, type Row } from "../plans.ts";

export async function nightly(ask: AskPlan, params: { workflow: string; runs: number; seconds: number }) {
  const got = await ask("nightly", params);
  if (!got) return undefined;
  const of = (verdict: Row<"slow-reds">["verdict"]) => got.reds.rows.filter((r) => r.verdict === verdict);
  const coverage = said(got);
  return { params, confirmed: of("confirmed"), cannot_tell: of("cannot tell"), runs: of("run"), proves_now: got.proves.rows, notes: coverage.map((c) => c.says), coverage };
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
