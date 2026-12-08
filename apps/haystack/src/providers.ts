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

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { allCapabilities, type Atlas, type ProvidedCapability } from "./atlas.ts";
import { haystackDir, localState } from "./ledger.ts";
import { cached } from "./measure.ts";
import type { AtlasPinResult, PinProof } from "./pins.ts";

export interface ProviderConfig {
  description?: string;
  command?: string;
  patch?: string;
  inputs?: string[];
  timeout?: number;
  census?: string;
}

/** A census of IDs a provider gave (NS-316): disappearance is decided by identity, never by a count. */
export interface Census {
  items?: string[];
  pins?: string[];
  capabilities?: string[];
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
  /** The capability tree the provider gives (NS-317), for `[atlas] source = "provider:NAME"`. */
  capabilities?: ProvidedCapability[];
  /** IDs the provider gave that its census does not hold yet: a notice until `hs ratchets --update` adds them. */
  added?: { items: string[]; pins: string[]; capabilities?: string[] };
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
  // Optional history (NS-318). Missing history is unknown: an item with no date has no age, never "0d".
  /** The repository's own words for the state ("open (20 Nov): the cause found …"); `state` is the normalised one. */
  said?: string;
  /** When it was opened, YYYY-MM-DD. */
  date?: string;
  section?: string;
  owner?: string;
  /** IDs it waits on. */
  needs?: string[];
  /** The file it came from, when that differs from where it is written now. */
  source?: string;
}

/** Providers that vouch for pins (those with a command; an adapter-only provider has just a patch). */
export const providersOf = (config: { provider?: Record<string, ProviderConfig> }) =>
  Object.entries(config.provider ?? {}).filter((e): e is [string, ProviderConfig & { command: string }] => !!e[1].command);

function readCapabilities(name: string, list: unknown[], faults: string[]): ProvidedCapability[] {
  const out: ProvidedCapability[] = [];
  const seen = new Set<string>();
  for (const raw of list as Partial<ProvidedCapability>[]) {
    const id = typeof raw?.id === "string" ? raw.id : "";
    if (!id) faults.push(`provider ${name}: a capability with no id`);
    else if (seen.has(id)) faults.push(`provider ${name}: capability ${id} is listed twice`);
    else if (raw.path !== undefined && (!Array.isArray(raw.path) || raw.path.some((p) => typeof p !== "string" || !p))) faults.push(`provider ${name}: capability ${id}: path is not a list of headings`);
    else {
      seen.add(id);
      out.push({ id, ...(raw.title ? { title: String(raw.title) } : {}), ...(raw.description ? { description: String(raw.description) } : {}), ...(raw.path ? { path: raw.path } : {}) });
    }
  }
  return out;
}

/** "sha256:" over a set of IDs, sorted and joined by newlines: what a manifest's summary may claim. */
export const setDigest = (ids: string[]) => `sha256:${new Bun.CryptoHasher("sha256").update([...new Set(ids)].sort().join("\n")).digest("hex")}`;

const idsIn = (list: unknown) => (Array.isArray(list) ? list.map((x) => String((x as { id?: unknown })?.id ?? "")) : []);

function checkSummary(name: string, summary: unknown, items: unknown, pins: unknown, capabilities?: unknown): string[] {
  if (!summary || typeof summary !== "object") return [`provider ${name}: summary is not an object`];
  const s = summary as Record<string, unknown>;
  const out: string[] = [];
  for (const [what, list, count, set] of [["items", items, s.items, s.item_set], ["pins", pins, s.pins, s.pin_set], ["capabilities", capabilities, s.capabilities, s.capability_set]] as const) {
    const ids = idsIn(list);
    if (count !== undefined && count !== ids.length) out.push(`provider ${name}: summary says ${String(count)} ${what}, the manifest lists ${ids.length}`);
    if (set !== undefined && set !== setDigest(ids)) out.push(`provider ${name}: summary's ${{ items: "item_set", pins: "pin_set", capabilities: "capability_set" }[what]} does not match the ${what} listed`);
  }
  return out;
}

/**
 * Reads a manifest against the atlas; every problem is a fault, never a silent drop. Without an atlas only the header
 * and the items are read: the register needs a provider's items before the atlas can be loaded (facts.ts).
 */
export function readManifest(name: string, text: string, revision: string, atlas?: Atlas, atlasIds: Set<string> = new Set()): Omit<ProviderResult, "at"> {
  const base = { provider: name, revision, pins: [] as AtlasPinResult[], faults: [] as string[], proofs: {} as Record<string, PinProof[]> };
  let m: { schema?: unknown; revision?: unknown; pins?: unknown; items?: unknown; summary?: unknown; capabilities?: unknown };
  try {
    m = JSON.parse(text.slice(text.indexOf("{")));
  } catch {
    return { ...base, faults: [`provider ${name} printed no JSON manifest`] };
  }
  if (m.schema !== 1) return { ...base, faults: [`provider ${name}: manifest schema ${JSON.stringify(m.schema)} is not 1`] };
  if (!Array.isArray(m.pins) && !Array.isArray(m.items) && !Array.isArray(m.capabilities)) return { ...base, faults: [`provider ${name}: manifest has no pins, items or capabilities list`] };
  m.pins ??= [];
  // Stale results prove nothing about this revision (a dirty tree is checked against its HEAD).
  const head = revision.replace(/\+dirty$/, "");
  if (typeof m.revision !== "string" || !(m.revision.startsWith(head) || head.startsWith(m.revision)) || m.revision.length < 7)
    return { ...base, faults: [`provider ${name}: manifest is for revision ${String(m.revision)}, not ${head}`] };
  // Completeness (NS-316): a manifest may say what it holds. A count catches truncation; a digest of the sorted IDs
  // catches one ID lost while another appeared. A summary that disagrees with the lists is a fault, never a warning.
  if (atlas && m.summary !== undefined) base.faults.push(...checkSummary(name, m.summary, m.items, m.pins, m.capabilities));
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
  // Capabilities (NS-317): each needs an id, once; a path is a list of headings. Read with or without an atlas,
  // because the atlas may be made from them.
  const capabilities = Array.isArray(m.capabilities) ? readCapabilities(name, m.capabilities, base.faults) : undefined;
  if (capabilities) Object.assign(base, { capabilities });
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
      if (raw.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(raw.date))) base.faults.push(`provider ${name}: item ${id}: date "${raw.date}" is not YYYY-MM-DD`);
      if (raw.needs !== undefined && (!Array.isArray(raw.needs) || raw.needs.some((n) => typeof n !== "string"))) base.faults.push(`provider ${name}: item ${id}: needs is not a list of IDs`);
      const history = Object.fromEntries((["said", "date", "section", "owner", "source"] as const).filter((k) => typeof raw[k] === "string" && raw[k]).map((k) => [k, raw[k]]));
      items.push({ id, what: raw.what, state: raw.state, kind: raw.kind, pri: raw.pri, capability: raw.capability, file: raw.file, line: raw.line, ...history, ...(Array.isArray(raw.needs) ? { needs: raw.needs.map(String) } : {}) });
    }
    return { ...base, items };
  }
  return base;
}

/** The items a `provider:NAME` source names, from that provider's last accepted result (reading runs nothing). */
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
/** The last attempt, accepted or not: what a failed run actually said. */
export const attemptPath = (accepted: string) => accepted.replace(/\.json$/, ".attempt.json");

/** The last attempt a provider made, for saying why the accepted result is older. */
export function lastAttempt(root: string, name: string): ProviderResult | undefined {
  try {
    return JSON.parse(readFileSync(attemptPath(providerSavedPath(root, name)), "utf8")) as ProviderResult;
  } catch {
    return undefined;
  }
}

/** The last accepted result of each provider (no fault), for readers that must not run anything (health, stats). */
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
  /** A read (the kernel): never start a provider; use the result kept for these inputs, or say there is none (NS-343). */
  reuseOnly?: boolean;
  /** Runs the declared command (execute.ts's shell, with its timeout and process-group kill). */
  run: (command: string, timeout?: number) => Promise<{ exitCode: number; stdout: string; tail: string[]; timedOut?: string; outcome?: string }>;
}

/** What one provider printed, or why it could not be run. */
export interface ProviderOutput {
  name: string;
  text: string;
  failed: string;
  /** The cache key: command, revision and the digest of its declared inputs (absent with no inputs). */
  input?: string;
  /** A stored output stood in for running the command: same revision, same declared inputs. */
  reused?: boolean;
}

/** Runs each provider's command once (cached by its inputs and the revision). Reading the output is separate. */
export async function runProviders(o: ProviderRun, config: { provider?: Record<string, ProviderConfig> }): Promise<ProviderOutput[]> {
  const out: ProviderOutput[] = [];
  for (const [name, p] of providersOf(config)) {
    // Bound to the revision and the inputs' digest: the revision is part of the key, so a new commit runs it again.
    const { result, key, cached: reused } = await cached({ ...o, peek: o.reuseOnly }, `provider:${name}`, `${p.command}#${o.revision.replace(/\+dirty$/, "")}`, p.inputs, async () => {
      if (o.reuseOnly) return { text: "", failed: `provider ${name}: no accepted result for current inputs` };
      const r = await o.run(p.command, p.timeout);
      if (r.timedOut || r.exitCode !== 0)
        return { text: "", failed: `provider ${name} ${r.timedOut ?? (r.outcome === "refused" ? "was refused by the sandbox" : `exited ${r.exitCode}`)}: ${r.tail.slice(-2).join(" ")}`.trim() };
      return { text: r.stdout, failed: "" };
    });
    out.push({ name, ...result, ...(key ? { input: key } : {}), ...(reused ? { reused } : {}) });
  }
  return out;
}

/** The items each provider gave, before any atlas: undefined for one that failed or keeps no items. */
export const itemsOf = (outputs: ProviderOutput[], revision: string): Record<string, ProvidedItem[] | undefined> =>
  Object.fromEntries(outputs.map((r) => [r.name, r.failed ? undefined : readManifest(r.name, r.text, revision).items]));

/** The capability tree each provider gave, before any atlas. */
export const capabilitiesOf = (outputs: ProviderOutput[], revision: string): Record<string, ProvidedCapability[] | undefined> =>
  Object.fromEntries(outputs.map((r) => [r.name, r.failed ? undefined : readManifest(r.name, r.text, revision).capabilities]));

/**
 * Judges each output against the atlas and its census, and keeps the result for readers that must not run anything.
 * In a git repository a result that cannot be kept is a fault: a later read-only view would show an older one.
 */
export function judgeProviders(
  root: string,
  outputs: ProviderOutput[],
  revision: string,
  atlas: Atlas,
  atlasIds: Set<string>,
  config: { provider?: Record<string, ProviderConfig>; register?: { sources?: string[] }; atlas?: string | { source?: string } } = {},
  /** Accept each fault-free result at once (providePins). A command's snapshot is accepted whole, later (facts.ts). */
  accept = true,
): ProviderResult[] {
  const atlasSource = typeof config.atlas === "string" ? config.atlas : config.atlas?.source;
  return outputs.map((r) => {
    const read = r.failed ? { provider: r.name, revision, pins: [], faults: [r.failed], proofs: {} } : readManifest(r.name, r.text, revision, atlas, atlasIds);
    const done: ProviderResult = { ...read, at: new Date().toISOString() };
    // What .haystack makes it the authority for, it must give: a register source needs items, an atlas capabilities.
    if (!r.failed) {
      if (config.register?.sources?.includes(`provider:${r.name}`) && !done.items) done.faults.push(`provider ${r.name}: [register] sources names it, but it gave no items list`);
      if (atlasSource === `provider:${r.name}` && !done.capabilities?.length) done.faults.push(`provider ${r.name}: [atlas] source names it, but it gave no capabilities`);
    }
    const census = config.provider?.[r.name]?.census;
    if (census && !r.failed) takeCensus(root, census, done);
    // Attempted, then accepted: every attempt is kept beside the last accepted result, and only an attempt with no
    // fault replaces it, whole (written aside, then renamed). A failed attempt never overwrites what was accepted, so
    // read-only views show the last good result with its revision, and the attempt says what went wrong.
    try {
      const path = providerSavedPath(root, r.name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(attemptPath(path), JSON.stringify(done));
      if (accept && !done.faults.length) {
        writeFileSync(`${path}.next`, JSON.stringify(done));
        renameSync(`${path}.next`, path);
      }
    } catch (e) {
      if (haystackDir(root)) done.faults.push(`provider ${r.name}: its result could not be kept (${(e as Error).message}); read-only views would show an older one`);
    }
    return done;
  });
}

/** Reads a census file; undefined when there is none yet. A census that cannot be read is an error, not empty. */
export function readCensus(root: string, path: string): Census | undefined {
  const file = join(root, path);
  if (!existsSync(file)) return undefined;
  const c = JSON.parse(readFileSync(file, "utf8")) as Census;
  if ([c.items, c.pins, c.capabilities].some((l) => l !== undefined && !Array.isArray(l))) throw new Error(`${path}: items, pins and capabilities must be lists of IDs`);
  return c;
}

const MOST = 12;

/** Every census ID the provider no longer gives is a fault, by name; new IDs are noted as added. */
function takeCensus(root: string, path: string, r: ProviderResult) {
  let census: Census | undefined;
  try {
    census = readCensus(root, path);
  } catch (e) {
    r.faults.push(`provider ${r.provider}: census ${path} cannot be read (${(e as Error).message})`);
    return;
  }
  const now = { items: (r.items ?? []).map((i) => i.id), pins: r.pins.map((p) => p.name), capabilities: (r.capabilities ?? []).map((c) => c.id) };
  if (!census) {
    r.added = now;
    return;
  }
  r.added = { items: [], pins: [], capabilities: [] };
  for (const what of ["items", "pins", "capabilities"] as const) {
    const have = new Set(now[what]);
    const held = new Set(census[what] ?? []);
    const gone = [...held].filter((id) => !have.has(id));
    if (gone.length)
      r.faults.push(`provider ${r.provider}: ${gone.length} ${what} in ${path} are missing: ${gone.slice(0, MOST).join(", ")}${gone.length > MOST ? ` and ${gone.length - MOST} more` : ""} (retire one by removing it from the census)`);
    r.added[what] = now[what].filter((id) => !held.has(id));
  }
}

/** The census after an update: what it held, plus what the provider added. Nothing is ever removed here. */
export function grownCensus(root: string, path: string, r: ProviderResult): { census: Census; added: number } | undefined {
  const old = readCensus(root, path) ?? {};
  const add = { items: r.added?.items ?? [], pins: r.added?.pins ?? [], capabilities: r.added?.capabilities ?? [] };
  const n = add.items.length + add.pins.length + add.capabilities.length;
  if (!n && existsSync(join(root, path))) return undefined;
  const grow = (a: string[] = [], b: string[]) => [...new Set([...a, ...b])].sort();
  const census: Census = { items: grow(old.items, add.items), pins: grow(old.pins, add.pins) };
  if (old.capabilities?.length || add.capabilities.length) census.capabilities = grow(old.capabilities, add.capabilities);
  return { census, added: n };
}

/** Runs every provider and returns their pins and faults, one result for every reader. */
export async function providePins(o: ProviderRun, config: { provider?: Record<string, ProviderConfig> }, atlas: Atlas, atlasIds: Set<string>): Promise<ProviderResult[]> {
  return judgeProviders(o.root, await runProviders(o, config), o.revision, atlas, atlasIds, config);
}

/** Provider results as pins: each provided pin, and each fault as a pin that does not hold. */
export function asPins(results: ProviderResult[]): AtlasPinResult[] {
  return results.flatMap((r) => {
    const named = new Set(r.pins.map((p) => p.name));
    const loose = r.faults.filter((f) => ![...named].some((id) => id && f.includes(`${id}`)));
    return [...r.pins, ...loose.map((f) => ({ name: `provider:${r.provider}`, capability: "", claim: f, holds: false, detail: [f] }))];
  });
}
