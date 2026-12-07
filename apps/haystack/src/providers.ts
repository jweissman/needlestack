// Pin providers (NS-270): claims whose proofs hs cannot read itself, verified by the repository's own runner.
//
//   [provider.specs]
//   description = "magpie's .mag specs"
//   command = "bun script/spec-pins.ts"      # prints a manifest on stdout
//   inputs = ["spec/**", "script/spec-pins.ts"]
//
// The manifest (schema 1): { "schema": 1, "revision": "<git sha>", "pins": [{ "id": "travel/gold-is-continuous",
// "capability": "travel", "claim": "…", "proofs": [{ "file": "…", "test": "…" }], "holds": true, "detail": [] }] }
//
// The claims stay in the repository's own files; nothing is projected into the atlas. Provided pins join the atlas
// pins under their capability. A provider is declared and named like any check, never inferred. It fails closed:
// a failed, refused or timed-out command, output that is not a schema-1 manifest, a stale revision, a duplicate id,
// a capability the atlas lacks, or an id the atlas also claims is a pin that does not hold, and says why. The last
// result is kept (.git/haystack/providers/NAME.json) so health reads it without running anything.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { allCapabilities, type Atlas } from "./atlas.ts";
import { localState } from "./ledger.ts";
import { cached } from "./measure.ts";
import type { AtlasPinResult, PinProof } from "./pins.ts";

export interface ProviderConfig {
  description?: string;
  command?: string;
  patch?: string;
  inputs?: string[];
  timeout?: number;
}

export interface ProvidedPin {
  id: string;
  capability: string;
  claim: string;
  proofs: PinProof[];
  holds: boolean;
  detail: string[];
}

export interface ProviderResult {
  provider: string;
  revision: string;
  at: string;
  /** Pins the provider vouched for (each one checked against the atlas). */
  pins: AtlasPinResult[];
  /** Why the provider as a whole could not be believed; each fault is also a pin that does not hold. */
  faults: string[];
  /** Proof locations, for pointers and touched-pin reports. */
  proofs: Record<string, PinProof[]>;
  /** Register items the provider keeps where they live (the items verb, NS-215): read by `provider:NAME` sources. */
  items?: ProvidedItem[];
}

export interface ProvidedItem {
  id: string;
  what: string;
  state: string;
  kind?: string;
  pri?: string;
  capability?: string;
  /** Where the item is written, for pointers: a file and line in the repository's own format. */
  file?: string;
  line?: number;
}

/** Providers that vouch for pins (those with a command; an adapter-only provider has just a patch). */
export const providersOf = (config: { provider?: Record<string, ProviderConfig> }) =>
  Object.entries(config.provider ?? {}).filter((e): e is [string, ProviderConfig & { command: string }] => !!e[1].command);

/**
 * Reads a manifest against the atlas; every problem is a fault, never a silent drop. Without an atlas only the header
 * and the items are read: the register needs a provider's items before the atlas can be loaded (facts.ts).
 */
export function readManifest(name: string, text: string, revision: string, atlas?: Atlas, atlasIds: Set<string> = new Set()): Omit<ProviderResult, "at"> {
  const base = { provider: name, revision, pins: [] as AtlasPinResult[], faults: [] as string[], proofs: {} as Record<string, PinProof[]> };
  let m: { schema?: unknown; revision?: unknown; pins?: unknown; items?: unknown };
  try {
    m = JSON.parse(text.slice(text.indexOf("{")));
  } catch {
    return { ...base, faults: [`provider ${name} printed no JSON manifest`] };
  }
  if (m.schema !== 1) return { ...base, faults: [`provider ${name}: manifest schema ${JSON.stringify(m.schema)} is not 1`] };
  if (!Array.isArray(m.pins) && !Array.isArray(m.items)) return { ...base, faults: [`provider ${name}: manifest has no pins or items list`] };
  m.pins ??= [];
  // Stale results prove nothing about this revision (a dirty tree is checked against its HEAD).
  const head = revision.replace(/\+dirty$/, "");
  if (typeof m.revision !== "string" || !(m.revision.startsWith(head) || head.startsWith(m.revision)) || m.revision.length < 7)
    return { ...base, faults: [`provider ${name}: manifest is for revision ${String(m.revision)}, not ${head}`] };
  const caps = atlas ? allCapabilities(atlas) : new Set<string>();
  const seen = new Set<string>();
  for (const raw of atlas ? (m.pins as Partial<ProvidedPin>[]) : []) {
    const id = String(raw?.id ?? "");
    const problems: string[] = [];
    if (!id) problems.push("a pin with no id");
    if (seen.has(id)) problems.push(`${id} is listed twice`);
    if (atlasIds.has(id)) problems.push(`${id} is also in the atlas; a pin has one owner`);
    if (!raw?.capability || !caps.has(raw.capability)) problems.push(`${id}: capability "${raw?.capability}" is not in the atlas`);
    if (typeof raw?.holds !== "boolean") problems.push(`${id}: holds is not true or false`);
    if (!Array.isArray(raw?.proofs) || !raw.proofs.length) problems.push(`${id}: names no proof`);
    seen.add(id);
    if (problems.length) {
      base.faults.push(...problems.map((p) => `provider ${name}: ${p}`));
      if (id) base.pins.push({ name: id, capability: String(raw?.capability ?? ""), claim: String(raw?.claim ?? ""), holds: false, detail: problems });
      continue;
    }
    const detail = Array.isArray(raw.detail) ? raw.detail.map(String) : [];
    base.pins.push({ name: id, capability: raw.capability!, claim: String(raw.claim ?? id), holds: raw.holds!, detail: raw.holds ? detail : detail.length ? detail : [`${name} says it does not hold`] });
    base.proofs[id] = raw.proofs!.map((p) => ({ file: String(p.file), test: String(p.test) }));
  }
  // Items: each needs an id, what it is, and a state; one that lacks them is a fault, not a silent drop.
  if (Array.isArray(m.items)) {
    const items: ProvidedItem[] = [];
    const ids = new Set<string>();
    for (const raw of m.items as Partial<ProvidedItem>[]) {
      const id = String(raw?.id ?? "");
      if (!id || typeof raw?.what !== "string" || typeof raw?.state !== "string") {
        base.faults.push(`provider ${name}: item ${id || "with no id"} needs an id, what and state`);
        continue;
      }
      if (ids.has(id)) {
        base.faults.push(`provider ${name}: item ${id} is listed twice`);
        continue;
      }
      ids.add(id);
      items.push({ id, what: raw.what, state: raw.state, kind: raw.kind, pri: raw.pri, capability: raw.capability, file: raw.file, line: raw.line });
    }
    return { ...base, items };
  }
  return base;
}

/** The items a `provider:NAME` source names, from that provider's last saved result (reading runs nothing). */
export function providedItems(root: string, name: string): ProvidedItem[] | undefined {
  const p = providerSavedPath(root, name);
  if (!existsSync(p)) return undefined;
  try {
    return (JSON.parse(readFileSync(p, "utf8")) as ProviderResult).items;
  } catch {
    return undefined;
  }
}

// A linked worktree has a .git pointer file, not a directory. Keep provider memory beside the receipt ledger in the
// worktree's real git dir; retain the literal fallback for git-less fixtures.
export const providerSavedPath = (root: string, name: string) => localState(root, "providers", `${name}.json`);

/** The last result a provider gave, for readers that must not run anything (health, stats). */
export function lastProvided(root: string, config: { provider?: Record<string, ProviderConfig> }): ProviderResult[] {
  return providersOf(config).flatMap(([name]) => {
    const p = providerSavedPath(root, name);
    if (!existsSync(p)) return [];
    try {
      return [JSON.parse(readFileSync(p, "utf8")) as ProviderResult];
    } catch {
      return [];
    }
  });
}

export interface ProviderRun {
  root: string;
  revision: string;
  fresh?: boolean;
  /** Runs the declared command (execute.ts's shell, with its timeout and process-group kill). */
  run: (command: string, timeout?: number) => Promise<{ exitCode: number; stdout: string; tail: string[]; timedOut?: string; outcome?: string }>;
}

/** What one provider printed, or why it could not be run. */
export interface ProviderOutput {
  name: string;
  text: string;
  failed: string;
}

/** Runs each provider's command once (cached by its inputs and the revision). Reading the output is separate. */
export async function runProviders(o: ProviderRun, config: { provider?: Record<string, ProviderConfig> }): Promise<ProviderOutput[]> {
  const out: ProviderOutput[] = [];
  for (const [name, p] of providersOf(config)) {
    // Bound to the revision and the inputs' digest: the revision is part of the key, so a new commit runs it again.
    const { result } = await cached(o, `provider:${name}`, `${p.command}#${o.revision.replace(/\+dirty$/, "")}`, p.inputs, async () => {
      const r = await o.run(p.command, p.timeout);
      if (r.timedOut || r.exitCode !== 0)
        return { text: "", failed: `provider ${name} ${r.timedOut ?? (r.outcome === "refused" ? "was refused by the sandbox" : `exited ${r.exitCode}`)}: ${r.tail.slice(-2).join(" ")}`.trim() };
      return { text: r.stdout, failed: "" };
    });
    out.push({ name, ...result });
  }
  return out;
}

/** The items each provider gave, before any atlas: undefined for one that failed or keeps no items. */
export const itemsOf = (outputs: ProviderOutput[], revision: string): Record<string, ProvidedItem[] | undefined> =>
  Object.fromEntries(outputs.map((r) => [r.name, r.failed ? undefined : readManifest(r.name, r.text, revision).items]));

/** Judges each output against the atlas and keeps the result for readers that must not run anything. */
export function judgeProviders(root: string, outputs: ProviderOutput[], revision: string, atlas: Atlas, atlasIds: Set<string>): ProviderResult[] {
  return outputs.map((r) => {
    const read = r.failed ? { provider: r.name, revision, pins: [], faults: [r.failed], proofs: {} } : readManifest(r.name, r.text, revision, atlas, atlasIds);
    const done: ProviderResult = { ...read, at: new Date().toISOString() };
    try {
      const path = providerSavedPath(root, r.name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(done));
    } catch {
      // a repository without .git still verifies; only the saved copy is lost
    }
    return done;
  });
}

/** Runs every provider and returns their pins and faults, one result for every reader. */
export async function providePins(o: ProviderRun, config: { provider?: Record<string, ProviderConfig> }, atlas: Atlas, atlasIds: Set<string>): Promise<ProviderResult[]> {
  return judgeProviders(o.root, await runProviders(o, config), o.revision, atlas, atlasIds);
}

/** Provider results as pins: each provided pin, and each fault as a pin that does not hold. */
export function asPins(results: ProviderResult[]): AtlasPinResult[] {
  return results.flatMap((r) => {
    const named = new Set(r.pins.map((p) => p.name));
    const loose = r.faults.filter((f) => ![...named].some((id) => id && f.includes(`${id}`)));
    return [...r.pins, ...loose.map((f) => ({ name: `provider:${r.provider}`, capability: "", claim: f, holds: false, detail: [f] }))];
  });
}
