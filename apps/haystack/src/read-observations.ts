// What a verdict cites of what was read: the providers, lint and the register.

import { existsSync } from "node:fs";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { providerObservation, type Observation } from "./evidence.ts";
import type { Facts } from "./facts.ts";
import { expandSources } from "./register.ts";
import type { RunContext } from "./run-context.ts";

/** Each provider as observed for this command: what it gave, from which inputs, run or reused. */
export const providerObservations = (facts: Facts, config: HaystackConfig): Observation[] =>
  facts.providers.map((p) => providerObservation(p, config.provider?.[p.provider]?.inputs ?? [], facts.outputs.find((o) => o.name === p.provider)?.reused));

/** What lint saw: its counts, read from the register's sources and the atlas. */
export const lintObservation = (ctx: RunContext, r: { errors: unknown[]; warnings: unknown[] }, at: string): Observation => ({
  id: "lint",
  value: { errors: r.errors.length, warnings: r.warnings.length },
  sources: [...(ctx.config.register?.sources ?? []), ...(ctx.config.atlas?.source ? [ctx.config.atlas.source] : [])],
  revision: ctx.revision,
  at,
  execution: "ran",
});

/**
 * The register as this command read it (NS-695): every configured source with how much of it was read, and for a provider which result
 * its rows came from. Every rule over the register cites this one observation, so "no open P0" says over what it was established.
 */
export function registerObservation(ctx: RunContext, facts: Facts, at: string): Observation {
  const { items, faults, partial } = facts.register;
  const count = new Map<string, number>();
  for (const i of items) count.set(i.source, (count.get(i.source) ?? 0) + 1);
  const sources = expandSources(ctx.root, ctx.config.register?.sources).map((source) => {
    const n = count.get(source) ?? 0;
    if (source.startsWith("provider:")) {
      const p = facts.providers.find((x) => `provider:${x.provider}` === source);
      return { source, items: n, read: p?.items && !p.faults.length ? "whole" : "not read", ...(p ? { result: { revision: p.revision, at: p.at, ...(p.input ? { input: p.input } : {}) } } : {}) };
    }
    const lost = partial.find((x) => x.source === source);
    return { source, items: n, read: lost ? "not read" : existsSync(`${ctx.root}/${source}`) ? "whole" : "never written", ...(lost ? { why: lost.why } : {}) };
  });
  const whole = !faults.length && !partial.length && sources.every((s) => s.read !== "not read");
  return { id: "register", value: { items: items.length, coverage: whole ? "whole" : "partial", sources, ...(faults.length ? { faults } : {}) }, sources: sources.map((s) => s.source), revision: ctx.revision, at, execution: "ran" };
}
