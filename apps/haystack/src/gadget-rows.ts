// Measures and boundaries as rows of facts (NS-973), beside the ratchets, pins and notes. Nothing is run: a measure is as it was last read, whenever that
// was, and a boundary is judged from the files as they are.

import { freshOf } from "./boundaries.ts";
import { boundariesVerdict } from "./boundary-verdict.ts";
import { readings, series } from "./measure.ts";
import type { RunContext } from "./run-context.ts";

/** name, value, unit, at, revision, previous, description; one never read here has no value. */
export function measureRows({ root, config }: RunContext): unknown[][] {
  return Object.entries(config.measure ?? {}).map(([name, m]) => {
    const all = readings(root, { kind: "measure", name });
    const last = all.filter((r) => typeof r.value === "number").at(-1);
    const previous = series(all).filter((s) => s.revision !== last?.revision).at(-1);
    return [name, last?.value, m.unit, last?.observed ?? last?.at, last?.revision, previous?.value, m.description];
  });
}

/** name, holds, crossed, circling, stray, knot, knot_held, baseline, fault, as hs boundaries judges each. */
export async function boundaryRows(ctx: RunContext): Promise<unknown[][]> {
  const { found, verdict } = await boundariesVerdict(ctx, "boundaries", "");
  return found.map((r) => {
    const { crossed, circling, stray } = freshOf(r);
    const fault = verdict.explanation.find((f) => f.startsWith(`${r.name}: `))?.slice(r.name.length + 2);
    return [r.name, fault ? 0 : 1, crossed.length, circling.length, stray.length, r.knot.size, r.knot.baseline, ctx.config.boundary?.[r.name]?.baseline, fault];
  });
}
