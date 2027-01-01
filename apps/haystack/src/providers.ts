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
// result is kept (.git/haystack/providers/accepted.json names the generation, whole) so health reads it without running anything.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Capability as ProvidedCapability, Item as ProvidedItem, Pin, Ratchet as ProvidedRatchet, Test as ProvidedTest } from "../../../packages/provider/src/index.ts";
import { testFaults } from "../../../packages/provider/src/index.ts";
import { notePlaces, SHOWN } from "./anatomy.ts";
import { allCapabilities, type Atlas } from "./atlas.ts";
import { commonDirOf, forget, gitDirOf, headShaFromFiles, memoized, recordsIn } from "./gitmemo.ts";
import { haystackDir, isPure, localState } from "./state.ts";
import { cached, ruleKey } from "./measure.ts";
import type { AtlasPinResult, PinProof } from "./pins.ts";
import { staying, whileSame } from "./stays.ts";
import { hsRuns } from "./test-ends.ts";

export interface ProviderConfig {
  description?: string;
  command?: string;
  patch?: string;
  inputs?: string[];
  timeout?: number;
  census?: string;
  /** A named capability (NS-333): answers a request to tighten held ratchets with whole files, as an adapter's patch does. */
  tighten?: string;
  /** Runs the tests of one file that its manifest lists, and prints JUnit (NS-1154). */
  run?: string;
  /** What else a kept result depends on (NS-298). */
  cache_env?: string[];
  cache_ttl?: string;
}

/** A census of IDs a provider gave (NS-316): disappearance is decided by identity, never by a count. */
export interface Census {
  items?: string[];
  pins?: string[];
  capabilities?: string[];
  /** Names of the numeric ratchets the provider gave (NS-333): one that goes missing fails closed. */
  ratchets?: string[];
}

export type { ProvidedItem };

export type ProvidedPin = Pin & { detail: string[] };

export interface ProviderResult {
  provider: string;
  revision: string;
  at: string;
  /** The cache key of the run this result came from (command, revision, digest of its inputs): reads compare it (NS-520). */
  input?: string;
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
  added?: { items: string[]; pins: string[]; capabilities?: string[]; ratchets?: string[] };
  /** The tests it lists, for claims that the atlas makes (NS-1154). */
  tests?: ProvidedTest[];
  /** Numeric ratchets the provider supplies (NS-333): they gate like .haystack ratchets, as `PROVIDER/NAME`. */
  ratchets?: ProvidedRatchet[];
  /** Ratchets that cannot be believed in this result, by name, and why: unreadable, or supplied before and now gone. */
  ratchetErrors?: Record<string, string>;
}


/** Providers that vouch for pins (those with a command; an adapter-only provider has just a patch). */
export const providersOf = (config: { provider?: Record<string, ProviderConfig> }) =>
  Object.entries(config.provider ?? {}).filter((e): e is [string, ProviderConfig & { command: string }] => !!e[1].command);

function readCapabilities(name: string, list: unknown[], faults: string[], root?: string): ProvidedCapability[] {
  const out: ProvidedCapability[] = [];
  const seen = new Set<string>();
  for (const raw of list as Partial<ProvidedCapability>[]) {
    const id = typeof raw?.id === "string" ? raw.id : "";
    if (!id) faults.push(`provider ${name}: a capability with no id`);
    else if (seen.has(id)) faults.push(`provider ${name}: capability ${id} is listed twice`);
    else if (raw.path !== undefined && (!Array.isArray(raw.path) || raw.path.some((p) => typeof p !== "string" || !p))) faults.push(`provider ${name}: capability ${id}: path is not a list of headings`);
    else {
      const bad = declaredFault(`capability ${id}`, (raw as { declared?: unknown }).declared, root);
      if (bad) faults.push(`provider ${name}: ${bad}`);
      seen.add(id);
      out.push({ id, ...(raw.title ? { title: String(raw.title) } : {}), ...(raw.description ? { description: String(raw.description) } : {}), ...(raw.path ? { path: raw.path } : {}) });
    }
  }
  return out;
}

/** "sha256:" over a set of IDs, sorted and joined by newlines: what a manifest's summary may claim. */
export { setDigest } from "../../../packages/provider/src/index.ts";
import { bareArrayMessage, declaredFault, setDigest, unidentifiedFault } from "../../../packages/provider/src/index.ts";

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

/** What the last text read says: the register, the atlas and the pins are each read from the same one, and it can be 3 MB. */
const printed = (text: string): object => (lastPrinted?.text === text ? lastPrinted : (lastPrinted = { text, says: JSON.parse(text.slice(text.indexOf("{"))) })).says;
let lastPrinted: { text: string; says: object } | undefined;

/**
 * Reads a manifest against the atlas; every problem is a fault, never a silent drop. Without an atlas only the header
 * and the items are read: the register needs a provider's items before the atlas can be loaded (facts.ts).
 */
export function readManifest(name: string, text: string, revision: string, atlas?: Atlas, atlasIds: Set<string> = new Set(), root?: string): Omit<ProviderResult, "at"> {
  const base = { provider: name, revision, pins: [] as AtlasPinResult[], faults: [] as string[], proofs: {} as Record<string, PinProof[]> };
  let m: { schema?: unknown; revision?: unknown; pins?: unknown; items?: unknown; summary?: unknown; capabilities?: unknown; ratchets?: unknown; tests?: unknown };
  const t = text.trim();
  if (t.startsWith("[")) {
    try {
      const arr = JSON.parse(t);
      if (Array.isArray(arr)) return { ...base, faults: [`provider ${name}: ${bareArrayMessage(arr.length)}`] };
    } catch {}
  }
  try {
    m = { ...printed(text) };
  } catch {
    return { ...base, faults: [`provider ${name} printed no JSON manifest`] };
  }
  if (m.schema !== 1) return { ...base, faults: [`provider ${name}: manifest schema ${JSON.stringify(m.schema)} is not 1`] };
  if (!Array.isArray(m.pins) && !Array.isArray(m.items) && !Array.isArray(m.capabilities) && !Array.isArray(m.ratchets) && !Array.isArray(m.tests)) return { ...base, faults: [`provider ${name}: manifest has no pins, items, capabilities or ratchets list`] };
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
    const badDeclared = declaredFault(id, raw?.declared, root);
    if (badDeclared) problems.push(badDeclared);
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
  const capabilities = Array.isArray(m.capabilities) ? readCapabilities(name, m.capabilities, base.faults, root) : undefined;
  if (capabilities) Object.assign(base, { capabilities });
  if ((m as { unidentified?: unknown }).unidentified !== undefined) {
    const bad = unidentifiedFault((m as { unidentified?: unknown }).unidentified);
    if (bad) base.faults.push(`provider ${name}: ${bad}`);
  }
  if (m.tests !== undefined) {
    const list = Array.isArray(m.tests) ? (m.tests as ProvidedTest[]) : [];
    const ours = [...new Set(list.map((t) => String(t?.file)))].filter(hsRuns);
    base.faults.push(...testFaults(m.tests, root).concat(ours.map((f) => `tests: hs reads and runs ${f} itself, so no provider lists its tests`)).map((f) => `provider ${name}: ${f}`));
    Object.assign(base, { tests: list });
  }
  if (m.ratchets !== undefined) Object.assign(base, readRatchets(name, m.ratchets, base.faults));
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
      const badDeclared = declaredFault(`item ${id}`, (raw as { declared?: unknown }).declared, root);
      if (badDeclared) base.faults.push(`provider ${name}: ${badDeclared}`);
      if (raw.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(raw.date))) base.faults.push(`provider ${name}: item ${id}: date "${raw.date}" is not YYYY-MM-DD`);
      if (raw.needs !== undefined && (!Array.isArray(raw.needs) || raw.needs.some((n) => typeof n !== "string"))) base.faults.push(`provider ${name}: item ${id}: needs is not a list of IDs`);
      const history = Object.fromEntries((["said", "date", "section", "owner", "source"] as const).filter((k) => typeof raw[k] === "string" && raw[k]).map((k) => [k, raw[k]]));
      items.push({ id, what: raw.what, state: raw.state, kind: raw.kind, pri: raw.pri, capability: raw.capability, file: raw.file, line: raw.line, ...history, ...(Array.isArray(raw.needs) ? { needs: raw.needs.map(String) } : {}) });
    }
    return { ...base, items };
  }
  return base;
}

/** Numeric ratchets (NS-333), read strictly: one that cannot be read is an error by name, never a quiet drop. */
function readRatchets(name: string, list: unknown, faults: string[]): { ratchets: ProvidedRatchet[]; ratchetErrors: Record<string, string> } {
  const ratchets: ProvidedRatchet[] = [];
  const ratchetErrors: Record<string, string> = {};
  if (!Array.isArray(list)) {
    faults.push(`provider ${name}: ratchets is not a list`);
    return { ratchets, ratchetErrors };
  }
  const seen = new Set<string>();
  for (const raw of list as Partial<Record<keyof ProvidedRatchet, unknown>>[]) {
    const id = typeof raw?.name === "string" ? raw.name : "";
    const problems: string[] = [];
    if (!id) problems.push("a ratchet with no name");
    else if (seen.has(id)) problems.push(`ratchet ${id} is listed twice`);
    if (typeof raw?.value !== "number" || !Number.isFinite(raw.value)) problems.push(`ratchet ${id}: value is not a number`);
    if (typeof raw?.held !== "number" || !Number.isFinite(raw.held)) problems.push(`ratchet ${id}: held is not a number`);
    if (raw?.direction !== "lower" && raw?.direction !== "higher") problems.push(`ratchet ${id}: direction is not "lower" or "higher"`);
    if (typeof raw?.file !== "string" || !raw.file) problems.push(`ratchet ${id}: names no file`);
    if (!Number.isInteger(raw?.line) || (raw?.line as number) < 1) problems.push(`ratchet ${id}: line is not a line number`);
    if (raw?.unit !== undefined && typeof raw.unit !== "string") problems.push(`ratchet ${id}: unit is not text`);
    if (id) seen.add(id);
    if (problems.length) {
      faults.push(...problems.map((p) => `provider ${name}: ${p}`));
      if (id && !ratchetErrors[id]) ratchetErrors[id] = problems.join("; ");
      continue;
    }
    ratchets.push({ name: id, value: raw.value as number, held: raw.held as number, direction: raw.direction as "lower" | "higher", file: raw.file as string, line: raw.line as number, ...(raw.unit ? { unit: raw.unit as string } : {}) });
  }
  return { ratchets, ratchetErrors };
}

/** The items a `provider:NAME` source names, as reads see them (reading runs nothing). */
export function providedItems(root: string, name: string): ProvidedItem[] | undefined {
  return selectProviders(root, [name])[0]!.result?.items;
}

// A linked worktree has a .git pointer file, not a directory. Keep provider memory beside the receipt ledger in the
// worktree's real git dir; retain the literal fallback for git-less fixtures.
//
// NS-608: accepted results are generation-qualified and immutable: providers/gen-ID/NAME.json is written once and never
// changed. providers/accepted.json is the one manifest naming the generation a reader believes ({ schema: 2,
// generation, providers: { NAME: "gen-ID/NAME.json" } }); it is published by writing a temp file and renaming it. A
// reader opens the manifest once and reads only the files it names, so two verifies are never mixed. The attempts
// (providers/NAME.attempt.json, failed or not) are kept apart and are never read as accepted. Anything else (the
// layout before schema 2: providers/NAME.json) is no accepted result.
export const providerSavedPath = (root: string, name: string) => localState(root, "providers", `${name}.json`);
export const acceptedManifestPath = (root: string) => localState(root, "providers", "accepted.json");
/** The last attempt, accepted or not: what a failed run actually said. */
export const attemptPath = (accepted: string) => accepted.replace(/\.json$/, ".attempt.json");

/** The accepted manifest as read once: the generation and the file each provider's result lives in (relative to providers/). */
export interface AcceptedManifest {
  generation: string;
  providers: Record<string, string>;
  /** NS-696: what was accepted, by whom and under which configuration (facts.ts AcceptedSnapshot), published with the rows it counts. Absent only in one an older hs wrote. */
  snapshot?: unknown;
}

export const readAcceptedManifest = (root: string): AcceptedManifest | undefined => manifestAt(acceptedManifestPath(root));

const manifestAt = (path: string): AcceptedManifest | undefined => whileSame(`manifest\0${path}`, [path], () => manifestIn(path));
function manifestIn(path: string): AcceptedManifest | undefined {
  try {
    const m = JSON.parse(readFileSync(path, "utf8"));
    if (m?.schema !== 2 || typeof m.generation !== "string" || !m.providers || typeof m.providers !== "object") return undefined;
    for (const f of Object.values(m.providers)) if (typeof f !== "string" || !/^gen-[\w.-]+\/[\w.-]+\.json$/.test(f)) return undefined;
    return m;
  } catch {
    return undefined;
  }
}

/** A kept result, read once for one question while its file is the same one: a brief asked for the same 3 MB sixteen times. Whoever is given it changes nothing in it. */
function keptResult(root: string, path: string): ProviderResult {
  const at = statSync(path, { bigint: true });
  return memoized(root, `kept\0${path}\0${at.size}\0${at.mtimeNs}\0${at.ino}`, () => whileSame(path, [path], () => JSON.parse(readFileSync(path, "utf8")) as ProviderResult));
}

/** Every accepted result of one generation: the manifest is opened once. A file it names that cannot be read leaves that provider out. */
export function acceptedResults(root: string, m = readAcceptedManifest(root)): Map<string, ProviderResult> {
  const out = new Map<string, ProviderResult>();
  if (!m) return out;
  for (const [name, file] of Object.entries(m.providers)) {
    try {
      out.set(name, keptResult(root, localState(root, "providers", file)));
    } catch {}
  }
  return out;
}

/**
 * Publishes results as the accepted ones: each is written once into a new generation directory, then one manifest
 * naming that generation (the providers not given keep the file the current manifest names) replaces the old one by
 * rename. `snapshot`, what is said of them, is in that manifest, so a reader never sees one without the other (NS-696). A crash before the rename leaves the previous generation whole. Superseded generations older than `grace`
 * ms (readers that opened the old manifest may still be reading it) are removed; one the manifest names never is.
 */
export function publishAccepted(root: string, results: ProviderResult[], grace = 60_000, snapshot: unknown = null): string {
  const dir = localState(root, "providers");
  const generation = `gen-${Date.now().toString(36)}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  mkdirSync(join(dir, generation), { recursive: true });
  const providers: Record<string, string> = { ...(readAcceptedManifest(root)?.providers ?? {}) };
  for (const r of results) {
    const file = `${generation}/${r.provider.replace(/[^\w.-]+/g, "_")}.json`;
    writeFileSync(join(dir, file), JSON.stringify(r));
    providers[r.provider] = file;
  }
  const next = join(dir, `accepted.json.${generation}.next`);
  writeFileSync(next, JSON.stringify({ schema: 2, generation, providers, snapshot }));
  renameSync(next, acceptedManifestPath(root));
  sweepGenerations(root, grace);
  return generation;
}

/** Removes generations (and abandoned temp manifests) the current manifest does not name and that are older than grace ms. */
export function sweepGenerations(root: string, grace = 60_000): void {
  const dir = localState(root, "providers");
  const named = new Set(Object.values(readAcceptedManifest(root)?.providers ?? {}).map((f) => f.split("/")[0]));
  const now = Date.now();
  try {
    for (const entry of readdirSync(dir)) {
      const gen = entry.startsWith("gen-");
      if (!gen && !/^accepted\.json\..+\.next$/.test(entry)) continue;
      if (named.has(entry)) continue;
      try {
        // grace 0 removes at once: a just-written entry's mtime can read a fraction of a millisecond after Date.now()
        if (grace <= 0 || now - statSync(join(dir, entry)).mtimeMs >= grace) rmSync(join(dir, entry), { recursive: true, force: true });
      } catch {}
    }
  } catch {}
}

/** The last attempt a provider made, for saying why the accepted result is older. */
export function lastAttempt(root: string, name: string): ProviderResult | undefined {
  try {
    return keptResult(root, attemptPath(providerSavedPath(root, name)));
  } catch {
    return undefined;
  }
}

/**
 * What an ordinary read shows of one provider, and on what basis (NS-698). The cases, in order:
 *
 *   provisional   a newer run than the accepted one has no fault and was made from other inputs: verify was refused for something else (NS-1004)
 *   accepted      the manifest names a result for it that can be read, and no such run is newer; nothing but verify's pass changes it (NS-394, NS-584)
 *   unavailable   the manifest cannot be read, or the result it names cannot: a fault, never "none yet", and nothing stands in for it
 *   provisional   nothing was ever accepted for it, and its last run has no fault, zero items included (NS-692)
 *   provisional   nothing whole was ever read here, and another working tree of the clone has an accepted result: `from` names that tree (NS-1082)
 *   unavailable   otherwise: it has not run here, or its last run had a fault
 *
 * Only the last run is kept, so a faulty run after a whole one leaves nothing to show until something is accepted.
 */
export interface Selected {
  provider: string;
  basis: "accepted" | "provisional" | "unavailable";
  result?: ProviderResult;
  /** When a newer run stands before it: what verify last accepted. */
  accepted?: ProviderResult;
  /** Whose reading it is, when this working tree has none of its own (NS-1082): the folder of the tree that has. */
  from?: string;
  /** When unavailable: whether what was kept cannot be read, the last run was at fault, or there is none; and that in words. */
  why?: "unreadable" | "faulty" | "never run";
  fault?: string;
}

/**
 * Whether a run is shown before the accepted result (NS-1004): it is newer, has no fault, and was made from other inputs, which hold
 * the commit too. What was accepted at the commit that is checked out stays before a run of another one: a branch left behind is no news here.
 */
function standsBefore(run: ProviderResult, accepted: ProviderResult, head?: string): boolean {
  if (run.faults.length || !(run.at > accepted.at)) return false;
  // One that declares no inputs may say something else at the same commit, so what the two said is compared.
  if (run.input || accepted.input ? run.input === accepted.input : Bun.deepEquals({ ...run, at: "" }, { ...accepted, at: "" })) return false;
  const here = (r: ProviderResult) => !!head?.startsWith(r.revision.replace(/\+dirty$/, ""));
  return here(run) || !here(accepted);
}

/** Where the clone's other working trees keep what their providers said; the main one first. Files alone: no process (NS-1082). */
function siblings(root: string): { tree: string; providers: string }[] {
  const common = isPure() ? undefined : commonDirOf(root);
  if (!common) return [];
  const linked = join(common, "worktrees");
  const gits = [common, ...(existsSync(linked) ? readdirSync(linked).sort().map((n) => join(linked, n)) : [])];
  return gits.filter((git) => git !== gitDirOf(root)).map((git) => {
    let tree = dirname(common);
    if (git !== common) try { tree = dirname(readFileSync(join(git, "gitdir"), "utf8").trim()); } catch {}
    return { tree, providers: join(recordsIn(git, root), "providers") };
  });
}

/** The files that say what the other working trees accepted: while this one has nothing of its own, an answer moves with them. */
export const siblingManifests = (root: string): string[] => (existsSync(acceptedManifestPath(root)) ? [] : siblings(root).map((n) => join(n.providers, "accepted.json")));

/**
 * What another working tree of this clone accepted, for one that has read nothing itself (NS-1082): a lane just made has the same commit as the tree it was made
 * from. Read at this commit first, then at the newest one behind it, then the newest there is. Only reads are lent to: verify and every gate run the provider here.
 */
function lent(root: string, provider: string): { result: ProviderResult; from: string } | undefined {
  const all = siblings(root).flatMap(({ tree, providers }) => {
    const file = manifestAt(join(providers, "accepted.json"))?.providers[provider];
    try {
      const result = file ? keptResult(root, join(providers, file)) : undefined;
      return result && !result.faults.length ? [{ result, from: tree }] : [];
    } catch {
      return [];
    }
  }).sort((a, b) => (a.result.at < b.result.at ? 1 : -1));
  if (all.length < 2) return all[0];
  const commit = (r: ProviderResult) => r.revision.replace(/\+dirty$/, "");
  const head = headShaFromFiles(root) ?? "";
  const behind = (sha: string) => memoized(root, `behind\0${head}\0${sha}`, () => Bun.spawnSync(["git", "merge-base", "--is-ancestor", sha, "HEAD"], { cwd: root, stdout: "ignore", stderr: "ignore" }).exitCode === 0);
  return all.find((x) => head.startsWith(commit(x.result))) ?? all.find((x) => behind(commit(x.result))) ?? all[0];
}

export function selectProviders(root: string, names: string[]): Selected[] {
  const manifest = readAcceptedManifest(root);
  const broken = !manifest && existsSync(acceptedManifestPath(root));
  const accepted = acceptedResults(root, manifest);
  return names.map((provider): Selected => {
    if (broken) return { provider, basis: "unavailable", why: "unreadable", fault: "what verify accepted cannot be read (providers/accepted.json)" };
    const result = accepted.get(provider);
    if (result) {
      const newer = lastAttempt(root, provider);
      return newer && standsBefore(newer, result, headShaFromFiles(root)) ? { provider, basis: "provisional", result: newer, accepted: result } : { provider, basis: "accepted", result };
    }
    if (manifest?.providers[provider]) return { provider, basis: "unavailable", why: "unreadable", fault: `the accepted result cannot be read (providers/${manifest.providers[provider]})` };
    const last = lastAttempt(root, provider);
    const other = !last || last.faults.length ? lent(root, provider) : undefined;
    if (other) return { provider, basis: "provisional", ...other };
    if (!last) return { provider, basis: "unavailable", why: "never run", fault: "no items yet" };
    return last.faults.length ? { provider, basis: "unavailable", why: "faulty", fault: `its last run had a fault: ${last.faults[0]}` } : { provider, basis: "provisional", result: last };
  });
}

/** What reads show of each provider (no fault), for readers that must not run anything (health, stats): one generation. */
export function lastProvided(root: string, config: { provider?: Record<string, ProviderConfig> }): ProviderResult[] {
  return selectProviders(root, providersOf(config).map(([name]) => name)).flatMap((s) => (s.result ? [s.result] : []));
}

export interface ProviderRun {
  root: string;
  revision: string;
  fresh?: boolean;
  /** Runs the declared command (shell.ts's, with its timeout and process-group kill). */
  run: (command: string, timeout?: number) => Promise<{ exitCode: number; stdout: string; tail: string[]; timedOut?: string; outcome?: string }>;
  /** HEAD alone, for the key: known before `git status` has answered (NS-694). The command waits for nothing. */
  head?: string;
}

/** What one provider printed, or why it could not be run. */
export interface ProviderOutput {
  name: string;
  text: string;
  failed: string;
  /** The cache key: command, revision and the digest of its declared inputs (absent with no inputs). */
  input?: string;
  /** A stored output stood in for running the command: same revision, same declared inputs. */
  reused?: string;
  /** How long its command took, when it ran (NS-694): a slow provider is seen as the provider's. */
  ms?: number;
}

/** The command part of a provider's cache key: the revision without +dirty, so an uncommitted edit changes only the inputs' digest. */
export const providerCommand = (p: ProviderConfig, revision: string) => `${p.command}#${revision.replace(/\+dirty$/, "")}`;

/** The key of a provider's result at a revision, the one its run was kept under; undefined when it declares nothing it depends on. */
export const providerKey = (root: string, name: string, p: ProviderConfig, revision: string) => ruleKey(root, `provider:${name}`, providerCommand(p, revision), p);

/** What a failed command said of why: the line that names an error (a script's stack trace and its runtime's version come after it), else its last two. */
export function lastWords(tail: string[]): string {
  const said = tail.filter((l) => l.trim());
  return said.findLast((l) => /^\s*(?:error|[A-Z]\w*Error)\b[^:]*:/.test(l))?.trim() ?? said.slice(-2).join(" ");
}

/** Runs each provider's command once (cached by its inputs and the revision). Reading the output is separate. */
export async function runProviders(o: ProviderRun, config: { provider?: Record<string, ProviderConfig> }): Promise<ProviderOutput[]> {
  const out: ProviderOutput[] = [];
  for (const [name, p] of providersOf(config)) {
    // Bound to the revision and the inputs' digest: the revision is part of the key, so a new commit runs it again.
    let ms: number | undefined;
    const { result, key, why: reused } = await cached(o, `provider:${name}`, providerCommand(p, o.head ?? o.revision), p, async () => {
      const began = performance.now();
      const r = await o.run(p.command, p.timeout);
      ms = Math.round(performance.now() - began);
      if (r.timedOut || r.exitCode !== 0)
        return { text: "", failed: `provider ${name} ${r.timedOut ?? (r.outcome === "refused" ? "was refused by the sandbox" : `exited ${r.exitCode}`)}: ${lastWords(r.tail)}`.trim() };
      return { text: r.stdout, failed: "" };
    });
    out.push({ name, ...result, ...(key ? { input: key } : {}), ...(reused ? { reused } : {}), ...(ms === undefined ? {} : { ms }) });
  }
  return out;
}

/** What a provider headers, read without an atlas; the same text at the same revision reads the same. */
function headerOf(r: ProviderOutput, revision: string): ReturnType<typeof readManifest> {
  if (!staying()) return readManifest(r.name, r.text, revision);
  const key = `${r.name}\0${revision}`;
  const was = headers.get(key);
  if (was?.text === r.text) return was.read;
  if (headers.size > 12) headers.clear();
  const read = readManifest(r.name, r.text, revision);
  headers.set(key, { text: r.text, read });
  return read;
}
const headers = new Map<string, { text: string; read: ReturnType<typeof readManifest> }>();

/** The items each provider gave, before any atlas: undefined for one that failed or keeps no items. */
export const itemsOf = (outputs: ProviderOutput[], revision: string): Record<string, ProvidedItem[] | undefined> =>
  Object.fromEntries(outputs.map((r) => [r.name, r.failed ? undefined : headerOf(r, revision).items]));

/** The capability tree each provider gave, before any atlas. */
export const capabilitiesOf = (outputs: ProviderOutput[], revision: string): Record<string, ProvidedCapability[] | undefined> =>
  Object.fromEntries(outputs.map((r) => [r.name, r.failed ? undefined : headerOf(r, revision).capabilities]));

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
  const lists = new Map<string, string>(); // whose each file of tests is
  return outputs.map((r) => {
    const read = r.failed ? { provider: r.name, revision, pins: [], faults: [r.failed], proofs: {} } : readManifest(r.name, r.text, revision, atlas, atlasIds, root);
    const done: ProviderResult = { ...read, at: new Date().toISOString(), ...(r.input ? { input: r.input } : {}) };
    // What .haystack makes it the authority for, it must give: a register source needs items, an atlas capabilities.
    if (!r.failed) {
      if (config.register?.sources?.includes(`provider:${r.name}`) && !done.items) done.faults.push(`provider ${r.name}: [register] sources names it, but it gave no items list`);
      if (atlasSource === `provider:${r.name}` && !done.capabilities?.length) done.faults.push(`provider ${r.name}: [atlas] source names it, but it gave no capabilities`);
    }
    if (done.tests?.length && !config.provider?.[r.name]?.run) done.faults.push(`provider ${r.name}: it lists tests, and [provider.${r.name}] has no run to run them with`);
    for (const file of new Set(done.tests?.map((t) => t.file))) {
      if (lists.has(file)) done.faults.push(`provider ${r.name}: ${lists.get(file)} lists the tests of ${file} too; a file has one owner`);
      else lists.set(file, r.name);
    }
    const census = config.provider?.[r.name]?.census;
    if (census && !r.failed) takeCensus(root, census, done);
    expectRatchets(root, census, r.name, r.failed, done);
    // Attempted, then accepted: every attempt is kept beside the last accepted result, and only an attempt with no
    // fault replaces it, whole (written aside, then renamed). A failed attempt never overwrites what was accepted, so
    // read-only views show the last good result with its revision, and the attempt says what went wrong.
    try {
      const path = providerSavedPath(root, r.name);
      mkdirSync(dirname(path), { recursive: true });
      if (!saidBefore(root, r, done)) {
        writeFileSync(attemptPath(path), JSON.stringify(done));
        forget(root, "register"); // read before this ran, it has the items of the run before
      }
      if (accept && !done.faults.length) {
        publishAccepted(root, [done]);
      }
    } catch (e) {
      if (haystackDir(root)) done.faults.push(`provider ${r.name}: its result could not be kept (${(e as Error).message}); read-only views would show an older one`);
    }
    return done;
  });
}

/** Whether nothing ran and what is kept says all this already: a question then writes nothing, where it wrote 3 MB each time, and the run keeps the time it was made. */
function saidBefore(root: string, output: ProviderOutput, done: ProviderResult): boolean {
  const kept = output.reused ? lastAttempt(root, output.name) : undefined;
  return !!kept && kept.input === done.input && Bun.deepEquals({ ...kept, at: "" }, { ...done, at: "" });
}

/**
 * Fail closed (NS-333): a ratchet the provider gave before (named in its census, else in its last accepted result) is an
 * error by name when this result omits it or could not be read at all. It never holds by absence.
 */
function expectRatchets(root: string, censusPath: string | undefined, name: string, failed: string, r: ProviderResult) {
  let before: string[] | undefined;
  try {
    if (censusPath) before = readCensus(root, censusPath)?.ratchets;
  } catch {}
  if (!before) {
    try {
      before = (acceptedResults(root).get(name)?.ratchets ?? []).map((x) => x.name);
    } catch {
      before = [];
    }
  }
  const have = new Set((r.ratchets ?? []).map((x) => x.name));
  const other = r.faults.find((f) => !/ratchet/.test(f));
  for (const n of before) {
    if (have.has(n) || r.ratchetErrors?.[n]) continue;
    (r.ratchetErrors ??= {})[n] = failed || (other ? `the provider's output could not be believed (${other})` : "the provider no longer gives it");
    if (!failed && !other && !r.faults.length) r.faults.push(`provider ${name}: ratchet ${n} was given before and is missing now (retire it by removing it from its census)`);
  }
}

/** Reads a census file; undefined when there is none yet. A census that cannot be read is an error, not empty. */
export function readCensus(root: string, path: string): Census | undefined {
  const file = join(root, path);
  if (!existsSync(file)) return undefined;
  const c = JSON.parse(readFileSync(file, "utf8")) as Census;
  if ([c.items, c.pins, c.capabilities, c.ratchets].some((l) => l !== undefined && !Array.isArray(l))) throw new Error(`${path}: items, pins, capabilities and ratchets must be lists of IDs`);
  return c;
}

const MOST = 12;

/** NS-720: the first tracked line outside the census that still names each ID, as FILE:LINE. One look for them all: a large repository takes 2 s for each (NS-1060). */
function stillNamed(root: string, ids: string[], census: string): Map<string, string> {
  const at = new Map<string, string>();
  if (!ids.length) return at;
  const r = Bun.spawnSync(["git", "grep", "-nIwFo", ...ids.flatMap((id) => ["-e", id]), "--", ".", `:(exclude)${census}`], { cwd: root, stdout: "pipe", stderr: "ignore" });
  for (const [, place, id] of r.stdout.toString().matchAll(/^(.+?:\d+):(.+)$/gm)) if (!at.has(id!)) at.set(id!, place!);
  return at;
}

/** Every census ID the provider no longer gives is a fault, by name; new IDs are noted as added. */
function takeCensus(root: string, path: string, r: ProviderResult) {
  let census: Census | undefined;
  try {
    census = readCensus(root, path);
  } catch (e) {
    r.faults.push(`provider ${r.provider}: census ${path} cannot be read (${(e as Error).message})`);
    return;
  }
  const now = { items: (r.items ?? []).map((i) => i.id), pins: r.pins.map((p) => p.name), capabilities: (r.capabilities ?? []).map((c) => c.id), ratchets: (r.ratchets ?? []).map((x) => x.name) };
  if (!census) {
    r.added = now;
    return;
  }
  r.added = { items: [], pins: [], capabilities: [], ratchets: [] };
  // Of an answer that could not be believed every ID is missing, and that none was taken out needs no looking (NS-1060).
  const believed = !r.faults.length || Object.values(now).some((given) => given.length > 0);
  const vanished: string[] = [];
  for (const what of ["items", "pins", "capabilities", "ratchets"] as const) {
    const have = new Set(now[what]);
    const held = new Set(census[what] ?? []);
    const gone = [...held].filter((id) => !have.has(id));
    vanished.push(...gone.slice(0, SHOWN));
    if (gone.length)
      r.faults.push(`provider ${r.provider}: ${gone.length} ${what} in ${path} are missing: ${gone.slice(0, MOST).join(", ")}${gone.length > MOST ? ` and ${gone.length - MOST} more` : ""} (retire one by removing it from the census)`);
    r.added[what] = now[what].filter((id) => !held.has(id));
  }
  if (believed && vanished.length) notePlaces(() => stillNamed(root, [...new Set(vanished)], path));
}

/** The census after an update: what it held, plus what the provider added. Nothing is ever removed here. */
export function grownCensus(root: string, path: string, r: ProviderResult): { census: Census; added: number } | undefined {
  const old = readCensus(root, path) ?? {};
  const add = { items: r.added?.items ?? [], pins: r.added?.pins ?? [], capabilities: r.added?.capabilities ?? [], ratchets: r.added?.ratchets ?? [] };
  const n = add.items.length + add.pins.length + add.capabilities.length + add.ratchets.length;
  if (!n && existsSync(join(root, path))) return undefined;
  const grow = (a: string[] = [], b: string[]) => [...new Set([...a, ...b])].sort();
  const census: Census = { items: grow(old.items, add.items), pins: grow(old.pins, add.pins) };
  if (old.capabilities?.length || add.capabilities.length) census.capabilities = grow(old.capabilities, add.capabilities);
  if (old.ratchets?.length || add.ratchets.length) census.ratchets = grow(old.ratchets, add.ratchets);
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

let freshener: ((root: string, config?: { provider?: Record<string, ProviderConfig> }) => Promise<void>) | undefined;
/** staleness.ts registers how a read brings a provider up to date (NS-520); it runs a provider, so the layers beneath cannot import it. */
export const setFreshener = (f: typeof freshener) => void (freshener = f);
/** Before a read uses a provider's last result: re-run it if its declared inputs changed since (NS-520). A no-op where nothing registered. */
export const freshenProvided = (root: string, config?: { provider?: Record<string, ProviderConfig> }) => freshener?.(root, config) ?? Promise.resolve();
