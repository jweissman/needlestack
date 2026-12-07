// One facts snapshot per command (NS-315, Kyrie's N1). Before any requirement is judged, a command hydrates:
//
//   1. each configured provider runs once (or its cache is valid for these inputs at this revision);
//   2. the register is read, with provider items taken from those outputs, not from whatever was saved last;
//   3. the atlas is loaded (a projected atlas reads that register);
//   4. provided pins are judged against that atlas, and the result kept for read-only views.
//
// lint, pins, verify and every gate requirement in the command read this one snapshot, so no requirement has to run
// first for another to see the items ("pins before lint"), and a provider runs once however many ask. Read-only views
// (stats, health) keep reading the last kept result and never run a provider.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { loadAtlas, withProvided, type Atlas } from "./atlas.ts";
import { atlasPins } from "./pins.ts";
import { capabilitiesOf, itemsOf, judgeProviders, lastAttempt, lastProvided, runProviders, type ProviderResult, type ProviderRun } from "./providers.ts";
import { readRegister, type Provided, type RegisterFacts } from "./register.ts";

export interface Facts {
  revision: string;
  /** Provider items by provider name, as this command's providers gave them. */
  provided: Provided;
  register: RegisterFacts;
  /** The atlas, with each provided pin under its capability (NS-317): one pin relation for every reader. */
  atlas: Atlas;
  /** Each provider's judged result: pins, faults and proofs. */
  providers: ProviderResult[];
}

export interface FactsContext {
  root: string;
  config: HaystackConfig;
  revision: string;
  fresh?: boolean;
}

const memo = new WeakMap<FactsContext, Map<boolean, Promise<Facts>>>();

/** This command's snapshot: built once per context (and per `fresh`), shared by every reader in the command. */
export function hydrate(ctx: FactsContext, run: ProviderRun["run"], fresh = !!ctx.fresh): Promise<Facts> {
  let byFresh = memo.get(ctx);
  if (!byFresh) memo.set(ctx, (byFresh = new Map()));
  let facts = byFresh.get(fresh);
  if (!facts) {
    facts = build(ctx, run, fresh);
    byFresh.set(fresh, facts);
    // A failed build is not remembered: the next reader tries again rather than inheriting a rejection.
    facts.catch(() => byFresh!.delete(fresh));
  }
  return facts;
}

async function build(ctx: FactsContext, run: ProviderRun["run"], fresh: boolean): Promise<Facts> {
  const outputs = await runProviders({ root: ctx.root, revision: ctx.revision, fresh, run }, ctx.config);
  const provided = itemsOf(outputs, ctx.revision);
  const register = await readRegister(ctx.root, ctx.config.register, outputs.length ? provided : undefined);
  const atlas = await loadAtlas(ctx.root, ctx.config.atlas, ctx.config.atlas?.source ? [] : register.items, capabilitiesOf(outputs, ctx.revision));
  const ids = new Set(atlasPins(atlas).map(({ pin }) => pin.id));
  const providers = judgeProviders(ctx.root, outputs, ctx.revision, atlas, ids, ctx.config);
  return { revision: ctx.revision, provided, register, atlas: withProvided(atlas, providedPins(providers)), providers };
}

/** Every pin providers vouched for, with its proofs: what joins the atlas. */
const providedPins = (results: ProviderResult[]) => results.flatMap((r) => r.pins.filter((p) => p.capability).map((p) => ({ ...p, proofs: r.proofs[p.name] ?? [] })));

/**
 * The atlas for a view that must not run anything (hs atlas, publish, health, MCP): the accepted provider results,
 * their capabilities and pins, and a word when those are older than HEAD or the last attempt failed.
 */
export async function readAtlas(root: string, config: HaystackConfig, items: Parameters<typeof loadAtlas>[2]): Promise<{ atlas: Atlas; stale?: string; providers: ProviderResult[] }> {
  const results = lastProvided(root, config);
  const caps = Object.fromEntries(results.map((r) => [r.provider, r.capabilities]));
  const atlas = withProvided(await loadAtlas(root, config.atlas, items, caps), providedPins(results));
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, stderr: "ignore" }).stdout.toString().trim();
  const words: string[] = [];
  for (const name of Object.keys(config.provider ?? {}).filter((n) => config.provider![n]!.command)) {
    const accepted = results.find((r) => r.provider === name);
    const attempt = lastAttempt(root, name);
    if (!accepted) words.push(`provider ${name} has no accepted result yet: hs verify runs it`);
    else if (head && !head.startsWith(accepted.revision.replace(/\+dirty$/, "")) && !accepted.revision.startsWith(head)) words.push(`provider ${name}: accepted at ${accepted.revision.slice(0, 7)}, HEAD is ${head.slice(0, 7)} (stale)`);
    if (attempt && attempt.faults.length && attempt.at > (accepted?.at ?? "")) words.push(`provider ${name}: the last attempt failed: ${attempt.faults[0]}`);
  }
  return { atlas, stale: words.join("; ") || undefined, providers: results };
}
