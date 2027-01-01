// The verdict over the boundaries, over what boundaries.ts found.

import { judge as verdictOf, type Observation } from "./evidence.ts";
import { named, type RunContext } from "./run-context.ts";

/** Boundaries: an import that crosses a line not in the baseline, or a knot of files that grew. All, or the one named. */
export async function boundariesVerdict(ctx: RunContext, rule: string, at: string, prefix = "", only?: string) {
  const { checkBoundary, freshOf } = await import("./boundaries.ts");
  const found: Awaited<ReturnType<typeof checkBoundary>>[] = [];
  const observations: Observation[] = [];
  const fails: string[] = [];
  for (const [name, b] of named(ctx.config.boundary, only)) {
    const r = await checkBoundary(ctx.root, name, b);
    found.push(r);
    observations.push({ id: `boundary:${name}`, value: { fresh: r.fresh.length, knot: r.knot.size }, sources: [...Object.values(b.modules ?? {}).flat(), ...(b.baseline ? [b.baseline] : [])], revision: ctx.revision, at, execution: "ran" });
    const { crossed, circling, stray } = freshOf(r);
    for (const n of r.nothing) fails.push(`${prefix}${name}: ${n} (hs boundaries ${name})`);
    for (const v of crossed) fails.push(`${prefix}${name}: ${v} crosses a line (hs boundaries ${name})`);
    // A whole new folder may be in none: one line, and the first few (NS-866).
    if (stray.length) fails.push(`${prefix}${name}: ${stray.length === 1 ? `${stray[0]} is` : `${stray.length} files are`} in no module${stray.length > 1 ? `: ${stray.slice(0, 3).join(", ")}${stray.length > 3 ? ", …" : ""}` : ""} (hs boundaries ${name})`);
    // Allowed imports a cycle has caught are one line: naming hundreds hid the one that made it (NS-793). hsr says the same (crates/hsr/src/boundaries.rs).
    if (circling.length) fails.push(`${prefix}${name}: ${circling.length} allowed import${circling.length === 1 ? " is" : "s are"} now part of a cycle of modules (hs boundaries ${name})`);
    if (r.knot.baseline !== undefined && r.knot.size > r.knot.baseline) fails.push(`${prefix}${name}: a knot of ${r.knot.size} files import each other (baseline ${r.knot.baseline})`);
  }
  return { found, observations, verdict: verdictOf(rule, { n: found.length, of: "boundary" }, observations, fails, [], observations.filter((o) => fails.some((f) => f.startsWith(`${prefix}${o.id.slice("boundary:".length)}:`))).map((o) => `hs boundaries ${o.id.slice("boundary:".length)}`)) };
}
