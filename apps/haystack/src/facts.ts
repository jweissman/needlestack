import { counted, forget, headShaFromFiles, idOf, prefetch, snap, statusJob } from "./gitmemo.ts";
import { observing } from "./observation.ts";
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

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { headOf } from "./head.ts";
import { haystackDir, localState } from "./ledger.ts";
import { toolVersion } from "./version.ts";
import { worktreeDigest } from "./worktree.ts";
import type { Envelope } from "./evidence.ts";
import { loadAtlas, withProvided, type Atlas } from "./atlas.ts";
import { outsideOf } from "./outside-tests.ts";
import { atlasPins } from "./pins.ts";
import { freshenProvided, capabilitiesOf, itemsOf, judgeProviders, lastAttempt, providerKey, providersOf, publishAccepted, readAcceptedManifest, runProviders, selectProviders, setDigest, type ProviderOutput, type ProviderResult, type ProviderRun } from "./providers.ts";
import { providerRead } from "./register-unread.ts";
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
  /** What each provider printed, with its input digest: the attempted snapshot. */
  outputs: ProviderOutput[];
  created: string;
  /** sha256 of .haystack as this command read it (NS-696): an edit made while it runs is not what it judged by. */
  config: string;
}

export interface FactsContext {
  root: string;
  config: HaystackConfig;
  revision: string;
  fresh?: boolean;
  /** Never start a provider: reuse kept results or report none (the kernel's reads, NS-343). */
  reuseOnly?: boolean;
  /** The observation policy (observation.ts): a read never starts a provider, whoever built the context. */
  policy?: "collect" | "observe";
  run?: boolean;
  /** The .haystack text `config` was parsed from, empty without one. */
  configText?: string;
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

/** The digest of the .haystack text the command read; of the file as it is now when the caller did not carry it. */
function configDigest(ctx: FactsContext): string {
  let text = ctx.configText;
  try {
    text ??= readFileSync(`${ctx.root}/.haystack`, "utf8");
  } catch {}
  return text ? setDigest([text]) : "";
}

async function build(ctx: FactsContext, run: ProviderRun["run"], fresh: boolean): Promise<Facts> {
  const config = configDigest(ctx);
  if (ctx.reuseOnly || observing(ctx)) {
    const saved = new Map(selectProviders(ctx.root, providersOf(ctx.config).map(([name]) => name)).map((s) => [s.provider, [s.result, s.accepted]]));
    const providers = await Promise.all(providersOf(ctx.config).map(async ([name, declared]): Promise<ProviderResult> => {
      const key = await providerKey(ctx.root, name, declared, ctx.revision);
      const prior = saved.get(name)?.find((p) => p && !p.faults.length && (key ? p.input === key : p.revision === ctx.revision));
      if (prior) return prior;
      return { provider: name, revision: ctx.revision, at: new Date().toISOString(), pins: [], proofs: {}, faults: [`provider ${name}: no accepted result for current inputs`] };
    }));
    const provided = Object.fromEntries(providers.map((result) => [result.provider, result.items]));
    const caps = Object.fromEntries(providers.map((result) => [result.provider, result.capabilities]));
    const register = await readRegister(ctx.root, ctx.config.register, providers.length ? provided : undefined);
    const atlas = await loadAtlas(ctx.root, ctx.config.atlas, ctx.config.atlas?.source ? [] : register.items, caps);
    return { revision: ctx.revision, provided, register, atlas: withProvided(atlas, providedPins(providers), outsideOf(providers, ctx.config)), providers, outputs: [], created: new Date().toISOString(), config };
  }
  // NS-694: git status answers while the provider runs, not before it: together they take as long as the longer.
  const asked = providersOf(ctx.config).length ? prefetch(ctx.root, statusJob) : undefined;
  const alongside = {
    root: ctx.root,
    head: headOf(ctx.root) ?? "worktree",
    get revision() {
      return ctx.revision; // read after the command ended, when git has answered
    },
    fresh,
    run: async (command: string, timeout?: number) => {
      const ran = await run(command, timeout);
      await asked;
      return ran;
    },
  };
  const outputs = await runProviders(alongside, ctx.config);
  // The register and the atlas need the commit alone, so they are read while git still walks the files (NS-780).
  const at = asked ? alongside.head : ctx.revision;
  const provided = itemsOf(outputs, at);
  const register = await readRegister(ctx.root, ctx.config.register, outputs.length ? provided : undefined);
  const atlas = await loadAtlas(ctx.root, ctx.config.atlas, ctx.config.atlas?.source ? [] : register.items, capabilitiesOf(outputs, at));
  await asked;
  const ids = new Set(atlasPins(atlas).map(({ pin }) => pin.id));
  // Attempted: kept as each provider's attempt. Accepted only when the command's verdict passes (acceptFacts).
  const providers = judgeProviders(ctx.root, outputs, ctx.revision, atlas, ids, ctx.config, false);
  return { revision: ctx.revision, provided, register, atlas: withProvided(atlas, providedPins(providers), outsideOf(providers, ctx.config)), providers, outputs, created: new Date().toISOString(), config };
}

/**
 * The accepted snapshot's identity (the outside review, 2026-12-07): what was read, by which hs, under which
 * configuration, with which provider inputs and identity sets. Read-only views and long-running servers compare it
 * with HEAD, their own tool and the configuration, and say "stale" rather than mixing them.
 */
export interface AcceptedSnapshot {
  schema: 1;
  revision: string;
  tool: string;
  /** sha256 of .haystack as read. */
  config: string;
  /** What accepted it: verify, gate:NAME or pins. */
  by: string;
  created: string;
  accepted: string;
  providers: { name: string; schema: 1; input?: string; items: number; pins: number; capabilities: number; item_set: string; pin_set: string; capability_set: string; at: string }[];
}

/** Where an hs before NS-696 kept the snapshot, in a second write: read only while the manifest beside it is one that hs wrote. */
const snapshotPath = (root: string) => localState(root, "snapshot.json");

/**
 * The one acceptance rule (NS-394): a provider snapshot is accepted only by the verify gate's passing verdict, whole.
 * Any other gate, and `hs pins` alone, run the same checks over the same snapshot but never accept it. Returns the
 * accepted snapshot, or undefined when nothing was accepted.
 */
export function acceptSnapshot(root: string, facts: Facts, gate: string, outcome: string): AcceptedSnapshot | undefined {
  return gate === "verify" && outcome === "holds" ? acceptFacts(root, facts, "verify") : undefined;
}

/**
 * Writes a command's snapshot as the accepted one (only acceptSnapshot calls this): every provider's result and the identity record replace the
 * accepted ones together (each written aside, then renamed). A snapshot with any provider fault is never accepted.
 */
function acceptFacts(root: string, facts: Facts, by: string): AcceptedSnapshot | undefined {
  if (!facts.providers.length || facts.providers.some((p) => p.faults.length) || !haystackDir(root)) return undefined;
  const t = toolVersion();
  const snapshot: AcceptedSnapshot = {
    schema: 1,
    revision: facts.revision,
    tool: `${t.version}@${t.revision}`,
    config: facts.config,
    by,
    created: facts.created,
    accepted: new Date().toISOString(),
    providers: facts.providers.map((p) => {
      const ids = { items: (p.items ?? []).map((i) => i.id), pins: p.pins.map((x) => x.name), capabilities: (p.capabilities ?? []).map((c) => c.id) };
      const input = facts.outputs.find((o) => o.name === p.provider)?.input;
      return {
        name: p.provider,
        schema: 1 as const,
        ...(input ? { input } : {}),
        items: ids.items.length,
        pins: ids.pins.length,
        capabilities: ids.capabilities.length,
        item_set: setDigest(ids.items),
        pin_set: setDigest(ids.pins),
        capability_set: setDigest(ids.capabilities),
        at: p.at,
      };
    }),
  };
  // One generation, and one manifest naming it: that rename publishes the rows and what is said of them together (NS-608, NS-696).
  publishAccepted(root, facts.providers, undefined, snapshot);
  rmSync(snapshotPath(root), { force: true }); // an older hs kept it apart; nothing reads it once the manifest says it
  return snapshot;
}

/** The last accepted snapshot's identity, if any. */
export function acceptedSnapshot(root: string): AcceptedSnapshot | undefined {
  const manifest = readAcceptedManifest(root);
  if (manifest && "snapshot" in manifest) return (manifest.snapshot as AcceptedSnapshot | null) ?? undefined;
  const p = snapshotPath(root);
  if (!existsSync(p)) return undefined;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as AcceptedSnapshot;
  } catch {
    return undefined;
  }
}

/** Every pin providers vouched for, with its proofs: what joins the atlas. */
const providedPins = (results: ProviderResult[]) => results.flatMap((r) => r.pins.filter((p) => p.capability).map((p) => ({ ...p, proofs: r.proofs[p.name] ?? [] })));

/**
 * The atlas for a view that must not run anything (hs atlas, publish, health, MCP): the accepted provider results,
 * their capabilities and pins, and a word when those are older than HEAD or the last attempt failed.
 */
export async function readAtlas(root: string, config: HaystackConfig, items: Parameters<typeof loadAtlas>[2]): Promise<{ atlas: Atlas; stale?: string; providers: ProviderResult[]; provisional: string[] }> {
  // The atlas is read and parsed once per request and register read (NS-609), so what is made from it can be shared too.
  return snap(root, `atlas\0${idOf(config)}\0${items.length}\0${items.map((i) => `${i.id}:${i.state}`).join(",")}`, () => readAtlasNow(root, config, items));
}

async function readAtlasNow(root: string, config: HaystackConfig, items: Parameters<typeof loadAtlas>[2]): Promise<{ atlas: Atlas; stale?: string; providers: ProviderResult[]; provisional: string[] }> {
  counted("atlas");
  await freshenProvided(root, config);
  const selected = selectProviders(root, providersOf(config).map(([name]) => name));
  for (const s of selected) providerRead(s.provider, s.result ? undefined : s.fault);
  const results = selected.flatMap((s) => (s.result ? [s.result] : []));
  const provisional = selected.filter((s) => s.basis === "provisional" && !s.from).map((s) => s.provider);
  const caps = Object.fromEntries(results.map((r) => [r.provider, r.capabilities]));
  const atlas = withProvided(await loadAtlas(root, config.atlas, items, caps), providedPins(results), outsideOf(results, config));
  const providers = Object.keys(config.provider ?? {}).filter((n) => config.provider![n]!.command);
  // The revision is asked for only when a provider's staleness is judged against it (NS-331: a view that needs none starts no git).
  const head = providers.length ? (headShaFromFiles(root) ?? Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, stderr: "ignore" }).stdout.toString().trim()) : "";
  const words: string[] = [];
  for (const name of providers) {
    const accepted = results.find((r) => r.provider === name);
    const attempt = lastAttempt(root, name);
    if (!accepted) words.push(`provider ${name} has no accepted result yet: hs verify runs it`);
    else if (head && !head.startsWith(accepted.revision.replace(/\+dirty$/, "")) && !accepted.revision.startsWith(head)) words.push(`provider ${name}: ${provisional.includes(name) ? "last run, never accepted," : "accepted"} at ${accepted.revision.slice(0, 7)}, HEAD is ${head.slice(0, 7)} (stale)`);
    if (attempt && attempt.faults.length && attempt.at > (accepted?.at ?? "")) words.push(`provider ${name}: the last attempt failed: ${attempt.faults[0]}`);
  }
  return { atlas, stale: words.join("; ") || undefined, providers: results, provisional };
}

const evidencePath = (root: string, name: string) => localState(root, "evidence", `${name.replace(/[^\w.-]+/g, "_")}.json`);

/**
 * Keeps the last envelope a gate built (verify, or gate:NAME), pass or fail: a record of what was observed, not an
 * acceptance. Views that must not run anything (health, the pals) read it when it was taken at a clean HEAD (NS-296).
 */
export function keepEvidence(root: string, name: string, e: Envelope): void {
  if (!haystackDir(root)) return;
  const path = evidencePath(root, name);
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.next`, JSON.stringify({ ...e, inputs: worktreeDigest(root) }));
    renameSync(`${path}.next`, path);
    forget(root, "evidence");
  } catch {
    // evidence kept for views is a convenience; it never fails a gate
  }
}

/** The last envelope kept under NAME, if it reads. */
export function keptEvidence(root: string, name: string): Envelope | undefined {
  return snap(root, `evidence\0${name}`, () => keptEvidenceNow(root, name));
}

function keptEvidenceNow(root: string, name: string): Envelope | undefined {
  counted("kept evidence");
  const path = evidencePath(root, name);
  if (!existsSync(path)) return undefined;
  try {
    const e = JSON.parse(readFileSync(path, "utf8")) as Envelope;
    return e?.schema === 1 && Array.isArray(e.observations) && Array.isArray(e.verdicts) ? e : undefined;
  } catch {
    return undefined;
  }
}
