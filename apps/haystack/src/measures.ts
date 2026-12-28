// Takes the measures: numbers that are watched, not judged.

import { runCheck } from "./check-command.ts";
import { cached, keepMeasureTime, readings, recordedResult, recordReading, series, sourceTime } from "./measure.ts";
import { notObserved, observing } from "./observation.ts";
import { named, type RunContext } from "./run-context.ts";
import { lastNumber, why } from "./shell.ts";

export interface MeasureResult {
  name: string;
  value?: number;
  unit?: string;
  description?: string;
  cached?: boolean;
  /** With `cached`: why the kept result could stand in for a run (NS-298). */
  reused?: string;
  previous?: number;
  /** When what it read was made, where the measure says (NS-795). */
  observed?: string;
  error?: string;
}

/** What a measure's kept result is filed under: one kept before it said whose time it has is not reused for one that does. */
export const measureId = (name: string, m: { observed?: string }) => `measure:${name}${m.observed ? `#${m.observed}` : ""}`;

/** Measures are watched, not judged: a reading, its unit, and the previous revision's value. */
export async function takeMeasures(ctx: RunContext, only?: string): Promise<MeasureResult[]> {
  const out: MeasureResult[] = [];
  for (const [name, measure] of named(ctx.config.measure, only)) {
    if (!measure.command) {
      out.push({ name, unit: measure.unit, description: measure.description, error: `no command in .haystack [measure.${name}]: command = "…" prints its number` });
      continue;
    }
    const history = series(readings(ctx.root, { kind: "measure", name })).filter((s) => s.revision !== ctx.revision);
    // A read uses the cached or recorded reading that applies to this revision; with none it says so, and names `hs measure NAME`.
    if (observing(ctx)) {
      const kept = await recordedResult<{ value?: number }>(ctx, measureId(name, measure), measure.command, measure);
      const last = readings(ctx.root, { kind: "measure", name }).filter((r) => typeof r.value === "number" && r.revision === ctx.revision).at(-1);
      const value = kept?.value ?? last?.value;
      out.push({ name, unit: measure.unit, description: measure.description, ...(value !== undefined ? { value, cached: true } : { error: notObserved(`measure ${name} at this revision`, `hs measure ${name}`) }), previous: history.at(-1)?.value });
      continue;
    }
    const { result, cached: hit, why: reused } = await cached(ctx, measureId(name, measure), measure.command, measure, async (): Promise<{ value?: number; observed?: string; error?: string }> => {
      const began = performance.now();
      const r = await runCheck(ctx, `measure ${name}`, measure.command!, measure.timeout);
      keepMeasureTime(ctx.root, name, performance.now() - began);
      if (r.timedOut) return { error: r.timedOut };
      const value = lastNumber(r.stdout);
      if (value === undefined) return { error: why(r, 2).join(" ") || "command printed no number" };
      // Kept with the value, so that a reused reading keeps the time of what was read then (NS-795).
      const observed = measure.observed ? sourceTime(ctx.root, measure.observed).at : undefined;
      return { value, ...(observed ? { observed } : {}) };
    });
    if (result.value !== undefined) recordReading(ctx.root, { kind: "measure", name, at: new Date().toISOString(), revision: ctx.revision, value: result.value, cached: hit, ...(result.observed ? { observed: result.observed } : {}) });
    out.push({ name, unit: measure.unit, description: measure.description, ...result, cached: hit, ...(reused ? { reused } : {}), previous: history.at(-1)?.value });
  }
  return out;
}
