// A provider's side of the contract (NS-352, issue #5): the schema-1 manifest's types, and the helpers a repository's
// provider script needs so it never re-implements hs's hashing, ordering, revision or wire format. The repository
// owns its domain: which items, pins and capabilities exist, and their stable IDs.
//
//   import { emit, manifest, revision } from "needlestack/packages/provider/src/index.ts";
//   emit(manifest({ revision: revision(), items, pins, capabilities }));
//
// Stability: this module changes only by adding. A field or function is never renamed or removed while schema is 1.
// It imports nothing from hs, so a provider pinned to one release keeps working with the next.

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";

export const SCHEMA = 1 as const;

export interface Proof {
  /** A file in the repository, relative to its root. */
  file: string;
  /** The test, scenario or check in that file that proves the claim. */
  test: string;
}

/** Where an identity is written (NS-535): a file in the repository and a 1-based line, apart from the proofs that vouch for it. */
export interface Declared {
  file: string;
  line: number;
}

/**
 * NS-629: where an identity is authoritatively declared, for hs adopt mutations check and parity to remove before any search.
 * `path` is a file in the repository; name the line by `locator` (the first line holding that text) or `line` (1-based).
 * `json: true` removes the whole JSON object holding the line, not the line alone.
 */
export interface Declaration {
  path: string;
  locator?: string;
  line?: number;
  json?: boolean;
}

export interface Pin {
  /** Authored and stable: never a line number, the claim's words, a file path or a test name. */
  id: string;
  capability: string;
  claim: string;
  holds: boolean;
  proofs: Proof[];
  /** Where the pin is declared (a feature scenario, say), when that is not where its proof lives: hs adopt parity removes this line. */
  declared?: Declared;
  /** NS-629: where the pin is authoritatively declared. */
  declaration?: Declaration;
  /** Why it does not hold, when it does not. */
  detail?: string[];
}

export interface Item {
  id: string;
  what: string;
  state: string;
  kind?: string;
  pri?: string;
  capability?: string;
  file?: string;
  line?: number;
  /** Where the item is declared, when that differs from file and line. */
  declared?: Declared;
  /** NS-629: where the item is authoritatively declared. */
  declaration?: Declaration;
  said?: string;
  /** When it was opened, YYYY-MM-DD. Leave it out when unknown: missing history stays unknown. */
  date?: string;
  section?: string;
  owner?: string;
  needs?: string[];
  source?: string;
}

export interface Capability {
  id: string;
  title?: string;
  description?: string;
  /** Its place in the map, as headings from the top. */
  path?: string[];
  /** Where the capability is declared. */
  declared?: Declared;
  /** NS-629: where the capability is authoritatively declared. */
  declaration?: Declaration;
}

/** A numeric limit the repository holds in its own files (NS-333): gated like a .haystack ratchet, as `PROVIDER/NAME`. */
export interface Ratchet {
  /** Authored and stable, like an ID. */
  name: string;
  /** Today's reading. */
  value: number;
  /** The limit the repository holds. */
  held: number;
  /** Which way is better: "lower" is a ceiling, "higher" a floor. */
  direction: "lower" | "higher";
  /** Where the held value is written. */
  file: string;
  line: number;
  unit?: string;
}

/** A test of the repository's that hs cannot read or run (NS-1154). A pin of the atlas may name it; the provider's `run` says how it ended. */
export interface Test {
  file: string;
  /** As a pin names it: its groups and then its own name, joined by " > ". */
  name: string;
  /** Switched off: it proves nothing. */
  disabled?: boolean;
}

/** Everything wrong with a manifest's `tests` list, in plain words. With `root`, each file must be there. */
export function testFaults(list: unknown, root?: string): string[] {
  if (!Array.isArray(list)) return ["tests is not a list"];
  const out: string[] = [];
  const seen = new Set<string>();
  const gone = new Set<string>();
  for (const [k, t] of (list as (Partial<Test> | null)[]).entries()) {
    if (!t || typeof t.file !== "string" || !t.file || typeof t.name !== "string" || !t.name) out.push(`tests[${k}] needs a file and a name`);
    else if (!insideRepository(t.file)) out.push(`tests: ${t.file} is outside the repository`);
    else {
      if (t.disabled !== undefined && typeof t.disabled !== "boolean") out.push(`tests: ${t.file} › ${t.name}: disabled is not true or false`);
      if (seen.has(`${t.file}\0${t.name}`)) out.push(`tests: ${t.file} › ${t.name} is listed twice`);
      if (root && !gone.has(t.file) && !seen.has(t.file) && !existsSync(join(root, t.file))) gone.add(t.file), out.push(`tests: ${t.file} does not exist`);
      seen.add(t.file).add(`${t.file}\0${t.name}`);
    }
  }
  return out;
}

/** A claim the repository makes that carries no authored id (NS-539). hs lists these and suggests ids for review; it never turns one into an identity. */
export interface Unidentified {
  kind: "pin" | "item" | "capability";
  file: string;
  /** 1-based. */
  line: number;
  /** The claim as the repository words it, for a person to recognise. Never used to derive an id. */
  text: string;
  /** The capability or item it sits under, when there is one. */
  under?: string;
}

/** What is wrong with a manifest's `unidentified` list, in plain words, or undefined. */
export function unidentifiedFault(list: unknown): string | undefined {
  if (!Array.isArray(list)) return "unidentified is not a list";
  for (const [k, u] of list.entries()) {
    const x = u as Partial<Unidentified> | null;
    if (!x || typeof x !== "object" || !["pin", "item", "capability"].includes(x.kind as string)) return `unidentified[${k}]: kind is "pin", "item" or "capability"`;
    if (typeof x.file !== "string" || !x.file || !Number.isInteger(x.line) || (x.line as number) < 1) return `unidentified[${k}]: needs a file and a 1-based line`;
    if (typeof x.text !== "string" || !x.text) return `unidentified[${k}]: needs the claim's text`;
    if (x.under !== undefined && typeof x.under !== "string") return `unidentified[${k}]: under is not text`;
  }
  return undefined;
}

export interface Summary {
  items: number;
  pins: number;
  capabilities: number;
  item_set: string;
  pin_set: string;
  capability_set: string;
}

export interface Manifest {
  schema: typeof SCHEMA;
  revision: string;
  summary: Summary;
  capabilities: Capability[];
  items: Item[];
  pins: Pin[];
  /** Optional: the repository's held numbers (NS-333). */
  ratchets?: Ratchet[];
  /** Optional: tests that hs cannot read or run (NS-1154). */
  tests?: Test[];
  /** Optional: claims with no authored id (NS-539), for `hs adopt ids`. Never ids in waiting: hs derives nothing from them. */
  unidentified?: Unidentified[];
}

/** "sha256:" over a set of IDs, sorted and joined by newlines: the digest a summary carries. */
export function setDigest(ids: string[]): string {
  return `sha256:${new Bun.CryptoHasher("sha256").update([...new Set(ids)].sort().join("\n")).digest("hex")}`;
}

/** The commit HEAD names, for the manifest's revision. */
export function revision(root = process.cwd()): string {
  const r = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git rev-parse HEAD failed in ${root}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString().trim();
}

const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

const byTest = (ts: Test[]) => { const key = (t: Test) => `${t?.file}\0${t?.name}`; return [...ts].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)); };

/** The summary of the lists as given: counts and set digests. */
export function summarize(lists: { items?: { id: string }[]; pins?: { id: string }[]; capabilities?: { id: string }[] }): Summary {
  const ids = (xs?: { id: string }[]) => (xs ?? []).map((x) => x.id);
  return {
    items: ids(lists.items).length,
    pins: ids(lists.pins).length,
    capabilities: ids(lists.capabilities).length,
    item_set: setDigest(ids(lists.items)),
    pin_set: setDigest(ids(lists.pins)),
    capability_set: setDigest(ids(lists.capabilities)),
  };
}

/** A complete manifest: lists sorted by ID, so two runs over the same repository print the same bytes. */
export function manifest(parts: { revision: string; items?: Item[]; pins?: Pin[]; capabilities?: Capability[]; ratchets?: Ratchet[]; tests?: Test[]; unidentified?: Unidentified[] }): Manifest {
  const items = byId(parts.items ?? []);
  const pins = byId(parts.pins ?? []).map((p) => ({ ...p, proofs: [...p.proofs].sort((a, b) => `${a.file}\n${a.test}`.localeCompare(`${b.file}\n${b.test}`)) }));
  const capabilities = byId(parts.capabilities ?? []);
  const ratchets = parts.ratchets && [...parts.ratchets].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { schema: SCHEMA, revision: parts.revision, summary: summarize({ items, pins, capabilities }), capabilities, items, pins, ...(ratchets ? { ratchets } : {}), ...(parts.tests ? { tests: byTest(parts.tests) } : {}), ...(parts.unidentified ? { unidentified: parts.unidentified } : {}) };
}

/** A fault in a manifest, with the identity it concerns when there is one. */
/** NS-479: what to say when a provider prints a bare JSON array: the shape to wrap it in, and the skeleton that does. */
export function bareArrayMessage(n: number, skeleton = "scripts/haystack-provider.ts"): string {
  return `the provider printed a bare JSON array of ${n} ${n === 1 ? "entry" : "entries"}, not a manifest; wrap it as { "schema": 1, "revision": "<git rev>", "items": [ ... ] } (hs adopt provider writes a skeleton, ${skeleton}, that prints this shape)`;
}

export interface Fault {
  rule: string;
  message: string;
  id?: string;
}

/**
 * What is wrong with an identity's `declared` field (NS-535), in plain words, or undefined. With `root`, a file that
 * does not exist there is a fault too: the declaration is what a parity mutation removes, so it must be real.
 */
export function declaredFault(what: string, declared: unknown, root?: string): string | undefined {
  if (declared === undefined) return undefined;
  const d = declared as { file?: unknown; line?: unknown } | null;
  if (!d || typeof d !== "object" || typeof d.file !== "string" || !d.file || !Number.isInteger(d.line) || (d.line as number) < 1) return `${what}: declared needs a file and a 1-based line, like { "file": "features/a.feature", "line": 3 }`;
  if (root && !existsSync(join(root, d.file))) return `${what}: declared names ${d.file}, which does not exist in the repository`;
  return undefined;
}

/**
 * NS-629: what is wrong with an identity's `declaration`, in plain words, or undefined. With `root`, the path must exist
 * there and the locator be found in it, or the line be in range: a declaration hs cannot apply is a finding, not a crash.
 */
/** A repository-relative path that stays inside the repository: not absolute, no leading `..` once normalized. */
export function insideRepository(path: string): boolean {
  const n = normalize(path);
  return !isAbsolute(path) && n !== ".." && !n.startsWith("../") && !n.startsWith("..\\");
}

export function declarationFault(what: string, declaration: unknown, root?: string, files: Map<string, string[] | null> = new Map()): string | undefined {
  if (declaration === undefined) return undefined;
  const d = declaration as { path?: unknown; locator?: unknown; line?: unknown; json?: unknown } | null;
  const shape = `${what}: declaration needs a path and a locator or a 1-based line, like { "path": "doc/map.json", "locator": "\"id\": \"x\"", "json": true }`;
  if (!d || typeof d !== "object" || typeof d.path !== "string" || !d.path) return shape;
  if (d.locator === undefined && d.line === undefined) return shape;
  if (d.locator !== undefined && (typeof d.locator !== "string" || !d.locator)) return shape;
  if (d.line !== undefined && (!Number.isInteger(d.line) || (d.line as number) < 1)) return shape;
  if (d.json !== undefined && typeof d.json !== "boolean") return `${what}: declaration json must be true or false`;
  // A mutation edits the declared file in a throwaway worktree: a path that leaves the repository would edit something else.
  if (!insideRepository(d.path)) return `${what}: declaration path ${d.path} must be relative to the repository root and stay inside it`;
  if (!root) return undefined;
  const file = join(root, d.path);
  if (!existsSync(file)) return `${what}: declaration names ${d.path}, which does not exist in the repository`;
  // One read per file, not per identity: a register of thousands of rows declares them all in one large file.
  if (!files.has(file)) {
    try {
      files.set(file, readFileSync(file, "utf8").split("\n"));
    } catch {
      files.set(file, null);
    }
  }
  const lines = files.get(file);
  if (!lines) return `${what}: declaration names ${d.path}, which cannot be read as a file`;
  if (typeof d.locator === "string") return lines.some((l) => l.includes(d.locator as string)) ? undefined : `${what}: declaration locator ${JSON.stringify(d.locator)} is not found in ${d.path}`;
  return (d.line as number) > lines.length ? `${what}: declaration line ${d.line} is past the end of ${d.path} (${lines.length} lines)` : undefined;
}

/**
 * Everything wrong with a manifest that can be known without the repository's atlas: schema, revision, IDs, summary,
 * capability references and proofs. hs reads a manifest by the same rules (apps/haystack/src/providers.ts).
 */
export function validate(value: unknown, opts: { revision?: string; root?: string } = {}): Fault[] {
  const faults: Fault[] = [];
  const fault = (rule: string, message: string, id?: string) => faults.push({ rule, message, ...(id ? { id } : {}) });
  const files = new Map<string, string[] | null>();
  if (Array.isArray(value)) return [{ rule: "json", message: bareArrayMessage(value.length) }];
  if (!value || typeof value !== "object") return [{ rule: "json", message: "the manifest is not a JSON object" }];
  const m = value as Record<string, unknown>;
  if (m.schema !== SCHEMA) fault("schema", `schema is ${JSON.stringify(m.schema)}, not 1`);
  const rev = typeof m.revision === "string" ? m.revision : "";
  if (rev.length < 7) fault("revision", `revision ${JSON.stringify(m.revision)} is not a commit`);
  else if (opts.revision) {
    const head = opts.revision.replace(/\+dirty$/, "");
    if (!(rev.startsWith(head) || head.startsWith(rev))) fault("revision", `the manifest is for ${rev.slice(0, 12)}, the repository is at ${head.slice(0, 12)}`);
  }
  const lists = { items: m.items, pins: m.pins, capabilities: m.capabilities } as Record<string, unknown>;
  if (!["items", "pins", "capabilities"].some((k) => Array.isArray(lists[k])) && !Array.isArray(m.ratchets) && !Array.isArray(m.tests)) fault("lists", "the manifest has no items, pins, capabilities, ratchets or tests list");
  const ids: Record<string, string[]> = { items: [], pins: [], capabilities: [] };
  for (const [what, list] of Object.entries(lists)) {
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      fault("lists", `${what} is not a list`);
      continue;
    }
    const seen = new Set<string>();
    list.forEach((x, k) => {
      const id = (x as { id?: unknown })?.id;
      if (typeof id !== "string" || !id.trim()) return void fault("ids", `${what}[${k}] has no id`);
      if (seen.has(id)) fault("ids", `${what}: ${id} is listed twice`, id);
      seen.add(id);
      ids[what]!.push(id);
    });
  }
  // The summary: counts and digests against the lists as given.
  if (m.summary !== undefined) {
    const s = m.summary as Record<string, unknown>;
    if (!s || typeof s !== "object") fault("summary", "summary is not an object");
    else
      for (const [what, count, set] of [["items", "items", "item_set"], ["pins", "pins", "pin_set"], ["capabilities", "capabilities", "capability_set"]] as const) {
        if (s[count] !== undefined && s[count] !== ids[what]!.length) fault("summary", `summary says ${String(s[count])} ${what}, the manifest lists ${ids[what]!.length}`);
        if (s[set] !== undefined && s[set] !== setDigest(ids[what]!)) fault("summary", `summary's ${set} does not match the ${what} listed`);
      }
  }
  // Capability references, when the manifest gives the capabilities (otherwise the atlas answers, at verify).
  const caps = Array.isArray(m.capabilities) ? new Set(ids.capabilities) : undefined;
  for (const item of Array.isArray(m.items) ? (m.items as Item[]) : []) {
    if (typeof item?.what !== "string" || typeof item?.state !== "string") fault("items", `item ${item?.id ?? "?"} needs what and state`, item?.id);
    if ((item as { priority?: unknown })?.priority !== undefined && item.pri === undefined) fault("items", `item ${item.id}: "priority" is not a field; priority is "pri" (S0-S3, P0-P3, high/medium/low or a number)`, item.id);
    if (item?.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(item.date))) fault("items", `item ${item.id}: date ${JSON.stringify(item.date)} is not YYYY-MM-DD`, item.id);
    if (caps && item?.capability && !caps.has(item.capability)) fault("references", `item ${item.id}: capability ${item.capability} is not in the capabilities list`, item.id);
    const bad = declaredFault(`item ${item?.id}`, item?.declared, opts.root);
    if (bad) fault("declared", bad, item?.id);
    const badDeclaration = declarationFault(`item ${item?.id}`, item?.declaration, opts.root, files);
    if (badDeclaration) fault("declared", badDeclaration, item?.id);
  }
  for (const pin of Array.isArray(m.pins) ? (m.pins as Pin[]) : []) {
    if (!pin?.capability) fault("references", `pin ${pin?.id ?? "?"} names no capability`, pin?.id);
    else if (caps && !caps.has(pin.capability)) fault("references", `pin ${pin.id}: capability ${pin.capability} is not in the capabilities list`, pin.id);
    const bad = declaredFault(`pin ${pin?.id}`, pin?.declared, opts.root);
    if (bad) fault("declared", bad, pin?.id);
    const badDeclaration = declarationFault(`pin ${pin?.id}`, pin?.declaration, opts.root, files);
    if (badDeclaration) fault("declared", badDeclaration, pin?.id);
    if (typeof pin?.holds !== "boolean") fault("proofs", `pin ${pin?.id ?? "?"}: holds is not true or false`, pin?.id);
    if (!Array.isArray(pin?.proofs) || !pin.proofs.length) fault("proofs", `pin ${pin?.id ?? "?"} names no proof`, pin?.id);
    else pin.proofs.forEach((p, k) => {
      if (typeof p?.file !== "string" || !p.file || typeof p?.test !== "string" || !p.test) fault("proofs", `pin ${pin.id}: proofs[${k}] needs a file and a test`, pin.id);
    });
  }
  for (const cap of Array.isArray(m.capabilities) ? (m.capabilities as Capability[]) : []) {
    const bad = declaredFault(`capability ${cap?.id}`, cap?.declared, opts.root);
    if (bad) fault("declared", bad, cap?.id);
    const badDeclaration = declarationFault(`capability ${cap?.id}`, cap?.declaration, opts.root, files);
    if (badDeclaration) fault("declared", badDeclaration, cap?.id);
  }
  if (m.ratchets !== undefined && !Array.isArray(m.ratchets)) fault("ratchets", "ratchets is not a list");
  if (m.tests !== undefined) for (const bad of testFaults(m.tests, opts.root)) fault("tests", bad);
  if (m.unidentified !== undefined) {
    const bad = unidentifiedFault(m.unidentified);
    if (bad) fault("unidentified", bad);
  }
  const names = new Set<string>();
  for (const r of Array.isArray(m.ratchets) ? (m.ratchets as Partial<Ratchet>[]) : []) {
    const n = typeof r?.name === "string" ? r.name : "";
    if (!n) fault("ratchets", "a ratchet has no name");
    else if (names.has(n)) fault("ratchets", `ratchet ${n} is listed twice`, n);
    names.add(n);
    if (typeof r?.value !== "number" || !Number.isFinite(r.value) || typeof r?.held !== "number" || !Number.isFinite(r.held)) fault("ratchets", `ratchet ${n}: value and held must be numbers`, n);
    if (r?.direction !== "lower" && r?.direction !== "higher") fault("ratchets", `ratchet ${n}: direction is "lower" or "higher"`, n);
    if (typeof r?.file !== "string" || !r.file || !Number.isInteger(r?.line) || (r.line as number) < 1) fault("ratchets", `ratchet ${n}: names no file and line`, n);
  }
  return faults;
}

/** The manifest as one sorted, order-independent value: what "the same output" means across runs. */
export function canonical(value: Manifest): string {
  const sortKeys = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(sortKeys) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sortKeys((x as Record<string, unknown>)[k])])) : x;
  const listed = <T extends { id: string }>(xs?: T[]) => (Array.isArray(xs) ? byId(xs) : xs);
  return JSON.stringify(sortKeys({ ...value, items: listed(value.items), pins: listed(value.pins), capabilities: listed(value.capabilities), ...(Array.isArray(value.tests) ? { tests: byTest(value.tests) } : {}) }));
}

/**
 * Prints the manifest, and only the manifest, to stdout. Say anything else on stderr (`note`): hs reads stdout as one
 * JSON document, and `hs provider check` calls anything around it contamination.
 */
export function emit(value: Manifest): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

/** A diagnostic for people, on stderr, never mixed into the manifest. */
export function note(...parts: unknown[]): void {
  process.stderr.write(`${parts.map(String).join(" ")}\n`);
}
