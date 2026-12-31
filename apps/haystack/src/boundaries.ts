// Boundaries: the architecture as a check. A repository names its modules (by path) and which may import which;
// Haystack reads every import and says which ones cross a line, and which cycles the imports make.
//
//   [boundary.architecture]
//   modules = { haystack = "apps/haystack/**", postbox = "packages/postbox/**", protocol = "packages/protocol/**" }
//   allow = { haystack = ["postbox", "protocol"], postbox = [], protocol = [] }   # a module not listed may import anything
//   ignore = ["**/*.test.ts"]
//   baseline = "ratchets/architecture.json"
//
// It is a ratchet, but over a set rather than a number. The baseline lists the violations known today, by edge
// ("apps/a.ts -> packages/b.ts"). A violation not in the baseline fails, even if another was fixed the same day.
// Fixed ones tighten the baseline with `hs boundaries --update`, which never adds one. With an empty baseline it is
// an existence test, like a ratchet at zero. Cycles are watched too:
//   - between modules: always a violation (a module that imports its importer is not a module);
//   - between files: the largest knot (strongly connected set of files) may not grow past its baseline.
//
// Reading imports is an adapter's job (NS-293): `language = "python"` reads Python's (`import a.b`, `from . import c`),
// resolved against `roots` (default: the repository and src/). TypeScript and JavaScript are the default.

import { idOf, memoized, snap } from "./gitmemo.ts";
import { readSources } from "./source-reads.ts";
import { filesOf, plainName } from "./plain-name.ts";
import { shapeProblems } from "./requirements.ts";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { forgetBetween } from "./stays.ts";

export interface BoundaryConfig {
  modules: Record<string, string | string[]>;
  allow?: Record<string, string[]>;
  /** Files scanned (default: every .ts, .tsx, .js, .mjs under the modules). */
  files?: string[];
  ignore?: string[];
  /** Count `import type` as a dependency (default true: a type is still a dependency). */
  types?: boolean;
  /** Every file read must be in a module (NS-866): one in none is a violation, which the baseline may hold. */
  complete?: boolean;
  baseline?: string;
  /** Which adapter reads the imports (default "typescript"). */
  language?: string;
  /** Python: the directories absolute imports resolve from (default ["", "src"]). */
  roots?: string[];
  /** Module → register capabilities placed in it, for items that cite no file (hs domains). */
  capabilities?: Record<string, string[]>;
}

/** What a boundary needs from an ecosystem: which files are source, and what each one imports. */
export interface DependencyAdapter {
  /** The files under a module's `dir/**`, as a glob suffix. */
  files: string;
  /** What a file's text says it imports, as written: of the text alone, so that it can be kept (NS-814). */
  reads(text: string): unknown[];
  /** The code `reads` is made of: when it changes, nothing kept is used. */
  by: string;
  /** The files (relative to the root) those lead to; a path that resolves to nothing is kept as written. `is` says whether a path from the root is a file. */
  leads(file: string, read: unknown[], b: BoundaryConfig, is: (path: string) => boolean): { to: string; typeOnly: boolean }[];
}

export interface Edge {
  from: string;
  to: string;
  /** The module each end belongs to (undefined: no module claims the file). */
  a?: string;
  b?: string;
  /** Of types alone: nothing of it is there when the code runs. */
  types?: true;
}

/** One way round a cycle of modules, and an import for each step of it (NS-793). */
export interface ModuleCycle {
  /** The modules in order, the first again at the end. It starts with the step no allow list has, where there is one. */
  modules: string[];
  /** For each step, one import that makes it. */
  witness: string[];
}

export interface BoundaryResult {
  name: string;
  /** Files that import something. How many were read at all is `coverage.scanned`. */
  files: number;
  /** The files read, those a module claims and those none does, those that import something, and each module's own (NS-792). */
  coverage: { scanned: number; assigned: number; unassigned: number; importing: number; modules: Record<string, number> };
  edges: number;
  /** Imports it says nothing of, since one side is in no module, and how many files are in none (NS-754). */
  unjudged: { imports: number; files: number };
  /** Module → module → how many file imports. */
  graph: Record<string, Record<string, number>>;
  violations: string[];
  /** Of those, the imports an allow list refuses; the rest are allowed ones that go round a cycle of modules (NS-793). */
  forbidden: string[];
  /** And the files in no module, where the boundary is `complete` (NS-866). */
  strays: string[];
  cycles: ModuleCycle[];
  /** Violations not in the baseline: these fail. */
  fresh: string[];
  /** Baseline violations that are gone: --update tightens. */
  fixed: string[];
  /** Module cycles, each as a path. */
  moduleCycles: string[][];
  /** Module pairs ("a>b") with at least one violation, and those of them an allow list refuses. */
  crossing: string[];
  refused: string[];
  /** The largest knot of files that import each other, and its baseline. */
  knot: { size: number; files: string[]; baseline?: number };
  status: "held" | "improved" | "regressed";
  /** NS-927: what it names that is no file (a module, or `files`): these fail, whatever the baseline holds. */
  nothing: string[];
  /** NS-502: source files in a directory a module lists files from, that no module claims. A warning, never a failure. */
  unassigned: { file: string; nearest?: string }[];
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;
const ENDS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
/** What a JavaScript name may have been written as: TypeScript imports x.ts as "./x.js". */
const WRITTEN: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

/** The file an import of `base` leads to, as bun and tsc find it: the file itself, the TypeScript it was compiled from, the name with an ending, or a folder's index (NS-813). */
function leadsTo(base: string, is: (path: string) => boolean): string | undefined {
  const end = /\.(?:[mc]?js|jsx)$/.exec(base)?.[0];
  // Each name is made only when those before it are no file: an adopter has 30,000 imports, and nearly all are what they say.
  if (is(base)) return base;
  const other = end && WRITTEN[end]!.find((e) => is(base.slice(0, -end.length) + e));
  if (other) return base.slice(0, -end.length) + other;
  const ending = ENDS.find((e) => is(base + e));
  if (ending) return base + ending;
  const within = base === "." ? "index" : `${base}/index`;
  const index = ENDS.find((e) => is(within + e));
  return index && within + index;
}

/** The relative imports in a source file: [specifier, type-only]. Comments are skipped; bare packages are not ours. */
export function importsOf(source: string): { spec: string; typeOnly: boolean }[] {
  let hit = imported.get(source);
  if (!hit) imported.set(source, (hit = scanImports(source)));
  return hit.map((i) => ({ ...i }));
}

const imported = new Map<string, { spec: string; typeOnly: boolean }[]>();
forgetBetween(() => imported.size > 2_000 && imported.clear()); // by its text, so never wrong, only large

function scanImports(source: string): { spec: string; typeOnly: boolean }[] {
  // What comes first decides: a string keeps the comment marks in it, and a comment has no strings or other comments (NS-996).
  const code = source.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|\/\/.*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === "/" ? "" : m));
  const out: { spec: string; typeOnly: boolean }[] = [];
  for (const m of code.matchAll(IMPORT)) {
    const spec = m[2] ?? m[3] ?? m[4];
    if (spec?.startsWith(".")) out.push({ spec, typeOnly: !!m[1] });
  }
  return out;
}

const typescript: DependencyAdapter = {
  files: "*.{ts,tsx,js,mjs}",
  reads: importsOf,
  by: `${IMPORT}${scanImports}`,
  leads: (from, read, _b, is) =>
    (read as ReturnType<typeof importsOf>).map(({ spec, typeOnly }) => {
      const base = join(dirname(from), spec).replace(/\/$/, "");
      return { to: leadsTo(base, is) ?? base, typeOnly };
    }),
};

/** Python's imports, as module names: "a.b" for `import a.b`, ".c" / "..d.e" for relative ones, each with what it names. */
export function pythonImportsOf(source: string): { module: string; names: string[] }[] {
  const code = source
    .replace(/("""|''')[\s\S]*?\1/g, "")
    .replace(/#.*$/gm, "")
    .replace(/\(([^)]*)\)/g, (_, inner: string) => inner.replace(/\n/g, " ")) // from x import (a,\n b)
    .replace(/\\\n/g, " ");
  const out: { module: string; names: string[] }[] = [];
  for (const line of code.split(/\n|;/)) {
    const from = /^\s*from\s+(\.*[\w.]*)\s+import\s+(.+)$/.exec(line);
    if (from) {
      out.push({ module: from[1]!, names: from[2]!.split(",").map((n) => n.trim().split(/\s+as\s+/)[0]!.trim()).filter((n) => n && n !== "*") });
      continue;
    }
    const imp = /^\s*import\s+(.+)$/.exec(line);
    if (imp) for (const m of imp[1]!.split(",")) out.push({ module: m.trim().split(/\s+as\s+/)[0]!.trim(), names: [] });
  }
  return out.filter((i) => i.module);
}

const python: DependencyAdapter = {
  files: "*.py",
  reads: pythonImportsOf,
  by: `${pythonImportsOf}`,
  leads(from, read, b, is) {
    const file = (dir: string, mod: string) => {
      const base = join(dir, ...mod.split(".").filter(Boolean));
      return [`${base}.py`, join(base, "__init__.py")].find(is);
    };
    const out: { to: string; typeOnly: boolean }[] = [];
    for (const { module, names } of read as ReturnType<typeof pythonImportsOf>) {
      const dots = /^\.*/.exec(module)![0].length;
      const rest = module.slice(dots);
      // A relative import climbs from the file's package; an absolute one is found under a source root, or is not ours.
      const dirs = dots ? [join(dirname(from), ...Array(dots - 1).fill(".."))] : (b.roots ?? ["", "src"]);
      for (const dir of dirs) {
        const pkg = rest ? file(dir, rest) : join(dir, "__init__.py");
        // `from a import b` names a submodule when a/b.py exists; otherwise it names something in a itself.
        const subs = names.map((n) => file(dir, rest ? `${rest}.${n}` : n)).filter((p): p is string => !!p);
        const hits = subs.length ? subs : pkg && is(pkg) ? [pkg] : [];
        if (!hits.length) continue;
        for (const to of hits) out.push({ to: normalize(to), typeOnly: false });
        break;
      }
    }
    return out;
  },
};

export const ADAPTERS: Record<string, DependencyAdapter> = { typescript, javascript: typescript, python };

const globs = (p: string | string[]) => (Array.isArray(p) ? p : [p]).map((g) => new Bun.Glob(g));

/** Which module a file belongs to: the first whose pattern matches. */
export function moduleOf(file: string, modules: Record<string, string | string[]>): string | undefined {
  let of = placers.get(modules);
  if (!of) placers.set(modules, (of = placer(modules)));
  return of(file);
}

/** By the modules as .haystack was read: the same few thousand files are placed for every item and every import. */
const placers = new WeakMap<object, (file: string) => string | undefined>();

function placer(named: Record<string, string | string[]>): (file: string) => string | undefined {
  const modules = Object.entries(named).map(([name, p]) => [name, globs(p)] as const);
  const known = new Map<string, string | undefined>();
  return (file) => {
    if (!known.has(file)) known.set(file, modules.find(([, g]) => g.some((x) => x.match(file)))?.[0]);
    return known.get(file);
  };
}

/** Every file a boundary reads and the module it is in, by path: what an adopter's own classifier can be compared with (NS-792). */
export async function placedFiles(root: string, b: BoundaryConfig): Promise<{ path: string; module: string | null }[]> {
  const of = placer(b.modules);
  return [...(await sourceFiles(root, b))].sort().map((path) => ({ path, module: of(path) ?? null }));
}

/** Strongly connected sets of a graph (Tarjan), largest first; only knots of two or more. */
export function knots(graph: Map<string, Set<string>>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    on.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!idx.has(w)) (visit(w), low.set(v, Math.min(low.get(v)!, low.get(w)!)));
      else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const scc: string[] = [];
      let w: string;
      do (w = stack.pop()!), on.delete(w), scc.push(w);
      while (w !== v);
      if (scc.length > 1) out.push(scc.sort());
    }
  };
  for (const v of graph.keys()) if (!idx.has(v)) visit(v);
  return out.sort((a, b) => b.length - a.length);
}

/** A cycle through a knot, as a path (for saying which modules import each other). */
const cycleIn = (knot: string[], graph: Map<string, Set<string>>): string[] => pathIn(knot[0]!, knot[0]!, new Set(knot), graph) ?? [...knot, knot[0]!];

/** The shortest way from one to another (or back to itself) inside a set, both ends included. */
function pathIn(from: string, to: string, set: Set<string>, graph: Map<string, Set<string>>): string[] | undefined {
  const prev = new Map<string, string>();
  const queue = [from];
  while (queue.length) {
    const v = queue.shift()!;
    for (const w of graph.get(v) ?? []) {
      if (!set.has(w)) continue;
      if (w === to) {
        const path = [v];
        while (path[0] !== from) path.unshift(prev.get(path[0]!)!);
        return [...path, to];
      }
      if (!prev.has(w)) (prev.set(w, v), queue.push(w));
    }
  }
  return undefined;
}

/**
 * The cycles among modules as a person needs them (NS-793): one for each forbidden step inside a knot, the shortest way back
 * from it, or the knot's own shortest where every step is allowed. The same cycle met from two of its steps is said once.
 */
function cyclesOf(moduleKnots: string[][], graph: Map<string, Set<string>>, refused: Set<string>, imports: Map<string, string>): ModuleCycle[] {
  const seen = new Set<string>();
  const out: ModuleCycle[] = [];
  for (const knot of moduleKnots) {
    const set = new Set(knot);
    const steps = knot.flatMap((a) => [...(graph.get(a) ?? [])].filter((b) => set.has(b) && refused.has(`${a}>${b}`)).sort().map((b) => [a, b] as const));
    const ways = steps.length ? steps.map(([a, b]) => [a, ...pathIn(b, a, set, graph)!]) : [cycleIn(knot, graph)];
    for (const modules of ways) {
      const ring = modules.slice(0, -1);
      const at = ring.indexOf([...ring].sort()[0]!);
      const key = [...ring.slice(at), ...ring.slice(0, at)].join(">");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ modules, witness: ring.map((a, i) => imports.get(`${a}>${modules[i + 1]}`)!) });
    }
  }
  return out;
}

/**
 * NS-927: what a boundary names that is no file here, in words: a module whose globs match none, and a `files` list that reads none. A boundary with
 * `files = []` says it names parts and judges nothing, so nothing is asked of it.
 */
export async function matchesNothing(root: string, b: BoundaryConfig): Promise<string[]> {
  if (b.files && !b.files.length) return [];
  const any = async (patterns: string[]) => {
    for (const pattern of patterns)
      try {
        if (plainName(root, pattern)?.length && !pattern.includes("node_modules/")) return true;
        for await (const f of new Bun.Glob(pattern).scan({ cwd: root, onlyFiles: true, dot: true })) if (!f.includes("node_modules/")) return true;
      } catch (e) {
        // A folder that is not there holds no file.
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    return false;
  };
  const out: string[] = [];
  for (const [name, p] of Object.entries(b.modules ?? {})) if (!(await any([p].flat()))) out.push(`module ${name} matches no file (${[p].flat().join(", ")})`);
  if (b.files && !(await any(b.files))) out.push(`files matches no file (${b.files.join(", ")}), so nothing is read`);
  return out;
}

/** Every source file the boundary covers (relative to root, ignores applied). */
export async function sourceFiles(root: string, b: BoundaryConfig): Promise<Set<string>> {
  const adapter = ADAPTERS[b.language ?? "typescript"];
  if (!adapter) throw new Error(`no boundaries adapter for language "${b.language}" (known: ${Object.keys(ADAPTERS).join(", ")})`);
  const patterns = b.files ?? Object.values(b.modules).flat().map((g) => (g.endsWith("**") ? `${g}/${adapter.files}` : g));
  const ignore = (b.ignore ?? []).map((g) => new Bun.Glob(g));
  const files = new Set<string>();
  for (const p of patterns)
    for (const f of filesOf(root, p))
      if (!f.includes("node_modules/") && !ignore.some((g) => g.match(f))) files.add(normalize(f));
  return files;
}

/** Something else to take from each file's text while it is open: of the text alone, and `by` is the code it is made of. */
export interface Also { /** What is kept of it is kept under this name. */ name: string; by: string; reads(text: string): string[]; each(from: string, found: string[]): void }

/** Every file the boundary covers, and its imports resolved to files. What each version of a file says is kept (source-reads.ts): opening them is nearly all of the time. */
export async function importGraph(root: string, b: BoundaryConfig, read?: Set<string>, of = (file: string) => moduleOf(file, b.modules), also?: Also): Promise<Edge[]> {
  const language = b.language ?? "typescript";
  const adapter = ADAPTERS[language]!;
  const files = read ?? (await sourceFiles(root, b));
  const edges: Edge[] = [];
  const known = memoized(root, "files that are there", () => new Map<string, boolean>());
  const is = (path: string) => {
    if (files.has(path)) return true;
    let there = known.get(path);
    if (there === undefined) known.set(path, (there = statSync(join(root, path), { throwIfNoEntry: false })?.isFile() ?? false));
    return there;
  };
  const said = await readSources(root, files, also ? `${language} and ${also.name}` : language, adapter.by + (also?.by ?? ""), (text) => ({ imports: adapter.reads(text), ...(also ? { found: also.reads(text) } : {}) }));
  for (const [from, { imports, found }] of said) {
    if (found) also!.each(from, found);
    for (const { to, typeOnly } of adapter.leads(from, imports, b, is)) {
      if (typeOnly && b.types === false) continue;
      edges.push({ from, to, a: of(from), b: of(to), ...(typeOnly ? { types: true } : {}) });
    }
  }
  return edges;
}

/**
 * NS-502: a module lists files (or a one-level glob) in a directory; a source file beside them that no module lists escapes the
 * check. Returns each such file with the module whose entries share its directory (most entries; first on a tie).
 */
export async function unassignedFiles(root: string, b: BoundaryConfig): Promise<{ file: string; nearest?: string }[]> {
  const adapter = ADAPTERS[b.language ?? "typescript"];
  if (!adapter) return [];
  const ignore = (b.ignore ?? []).map((g) => new Bun.Glob(g));
  const claimed = new Set<string>();
  const dirs = new Map<string, Map<string, number>>(); // directory → module → entries listed there
  for (const [mod, globs] of Object.entries(b.modules))
    for (const g of [globs].flat()) {
      if (g.includes("**")) continue; // a whole tree: nothing under it is left out
      const dir = dirname(normalize(g));
      const counts = dirs.get(dir) ?? new Map<string, number>();
      counts.set(mod, (counts.get(mod) ?? 0) + 1);
      dirs.set(dir, counts);
    }
  for (const globs of Object.values(b.modules))
    for (const g of [globs].flat()) for (const f of filesOf(root, g)) claimed.add(normalize(f));
  const out: { file: string; nearest?: string }[] = [];
  for (const [dir, counts] of dirs) {
    const nearest = [...counts].sort((x, y) => y[1] - x[1])[0]?.[0];
    for await (const f of new Bun.Glob(`${dir}/${adapter.files}`).scan({ cwd: root, onlyFiles: true })) {
      const file = normalize(f);
      if (claimed.has(file) || ignore.some((g) => g.match(file)) || out.some((o) => o.file === file)) continue;
      out.push({ file, ...(nearest ? { nearest } : {}) });
    }
  }
  return out.sort((x, y) => x.file.localeCompare(y.file));
}

/** What follows the name of a file that is in no module, among the violations. */
const STRAY = " is in no module";
const edgeName = (e: Edge) => `${e.from} -> ${e.to}`;

export interface BoundaryBaseline {
  violations: string[];
  knot: number;
}

export function readBaseline(root: string, b: BoundaryConfig): BoundaryBaseline | undefined {
  if (!b.baseline || !existsSync(join(root, b.baseline))) return undefined;
  return JSON.parse(readFileSync(join(root, b.baseline), "utf8")) as BoundaryBaseline;
}

/** `checkBoundary`, for a report of which several parts want the same one: judged once in its snapshot (NS-943). */
export const boundaryOnce = (root: string, name: string, b: BoundaryConfig): Promise<BoundaryResult> => snap(root, `boundary\0${name}\0${idOf(b)}`, () => checkBoundary(root, name, b));

export async function checkBoundary(root: string, name: string, b: BoundaryConfig): Promise<BoundaryResult> {
  const wrong = shapeProblems({ boundary: { [name]: b } } as unknown as HaystackConfig)[0];
  if (wrong) throw new Error(`${wrong.message} (hs lint)`);
  // Without files, only what is under a module is read, and all of that is in one: it would pass and have judged nothing.
  if (b.complete && !b.files) throw new Error(`boundary ${name}: complete needs files, which says what must be in a module`);
  const read = await sourceFiles(root, b);
  const of = placer(b.modules);
  const edges = await importGraph(root, b, read, of);
  const modules: Record<string, number> = Object.fromEntries(Object.keys(b.modules).map((m) => [m, 0]));
  let assigned = 0;
  const strays: string[] = [];
  for (const f of read) {
    const m = of(f);
    if (m) (modules[m]!++, assigned++);
    else if (b.complete) strays.push(`${f}${STRAY}`);
  }
  const graph: BoundaryResult["graph"] = {};
  const modGraph = new Map<string, Set<string>>();
  const fileGraph = new Map<string, Set<string>>();
  const violations: string[] = [];
  const refused = new Set<string>();
  for (const e of edges) {
    if (!fileGraph.has(e.from)) fileGraph.set(e.from, new Set());
    fileGraph.get(e.from)!.add(e.to);
    if (!e.a || !e.b || e.a === e.b) continue;
    (graph[e.a] ??= {})[e.b] = (graph[e.a]![e.b] ?? 0) + 1;
    if (!modGraph.has(e.a)) modGraph.set(e.a, new Set());
    modGraph.get(e.a)!.add(e.b);
    const allowed = b.allow?.[e.a];
    if (allowed && !allowed.includes(e.b)) (violations.push(edgeName(e)), refused.add(`${e.a}>${e.b}`));
  }
  const forbidden = [...violations].sort();
  const moduleKnots = knots(modGraph);
  const moduleCycles = moduleKnots.map((k) => cycleIn(k, modGraph));
  // An edge inside a module cycle that the allow list did not already refuse is a violation too.
  for (const cycle of moduleCycles)
    for (let k = 0; k + 1 < cycle.length; k++)
      for (const e of edges) if (e.a === cycle[k] && e.b === cycle[k + 1] && !violations.includes(edgeName(e))) violations.push(edgeName(e));
  violations.push(...strays);
  const fileKnots = knots(fileGraph);
  const byName = new Map(edges.map((e) => [edgeName(e), e]));
  const crossing = [...new Set(violations.map((v) => byName.get(v)).filter((e): e is Edge => !!e).map((e) => `${e.a}>${e.b}`))].sort();
  const base = readBaseline(root, b);
  const known = new Set(base?.violations ?? []);
  const fresh = violations.filter((v) => !known.has(v)).sort();
  const fixed = [...known].filter((v) => !violations.includes(v)).sort();
  const knot = { size: fileKnots[0]?.length ?? 0, files: fileKnots[0] ?? [], ...(base ? { baseline: base.knot } : {}) };
  const grew = base !== undefined && knot.size > base.knot;
  // The import shown for a step is a new one where there is one, else the first by name.
  const shown = new Map<string, string>();
  const isNew = new Set(fresh);
  for (const e of moduleKnots.length ? [...edges].sort((x, y) => Number(isNew.has(edgeName(y))) - Number(isNew.has(edgeName(x))) || (edgeName(x) < edgeName(y) ? -1 : 1)) : []) if (!shown.has(`${e.a}>${e.b}`)) shown.set(`${e.a}>${e.b}`, edgeName(e));
  const nothing = await matchesNothing(root, b);
  return {
    name,
    nothing,
    files: fileGraph.size,
    coverage: { scanned: read.size, assigned, unassigned: read.size - assigned, importing: fileGraph.size, modules },
    edges: edges.length,
    unjudged: { imports: edges.filter((e) => !e.a || !e.b).length, files: new Set(edges.flatMap((e) => [...(e.a ? [] : [e.from]), ...(e.b ? [] : [e.to])])).size },
    graph,
    violations: violations.sort(),
    forbidden,
    strays: strays.sort(),
    cycles: cyclesOf(moduleKnots, modGraph, refused, shown),
    fresh,
    fixed,
    moduleCycles,
    crossing,
    refused: [...refused].sort(),
    knot,
    unassigned: await unassignedFiles(root, b),
    status: fresh.length || grew || nothing.length ? "regressed" : fixed.length || (base && knot.size < base.knot) ? "improved" : "held",
  };
}

/** Tightens the baseline: drops fixed violations and lowers the knot. Never adds a violation unless `adopt` (the first time). */
export function updateBaseline(root: string, b: BoundaryConfig, r: BoundaryResult, adopt = false): BoundaryBaseline {
  if (!b.baseline) throw new Error(`boundary ${r.name} has no baseline file to write`);
  const base = readBaseline(root, b);
  if (base && r.fresh.length && !adopt) throw new Error(`${r.fresh.length} new violation(s) in ${r.name}: fix them; a baseline only tightens`);
  const next: BoundaryBaseline = {
    violations: base && !adopt ? base.violations.filter((v) => r.violations.includes(v)).sort() : r.violations,
    knot: base && !adopt ? Math.min(base.knot, r.knot.size) : r.knot.size,
  };
  mkdirSync(dirname(join(root, b.baseline)), { recursive: true });
  writeFileSync(join(root, b.baseline), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** What is new and fails: imports an allow list refuses, allowed ones that a cycle has caught, and files in no module. */
export function freshOf(r: Pick<BoundaryResult, "fresh" | "forbidden" | "strays">): { crossed: string[]; circling: string[]; stray: string[] } {
  const refused = new Set(r.forbidden);
  const lost = new Set(r.strays);
  return { crossed: r.fresh.filter((v) => refused.has(v)), circling: r.fresh.filter((v) => !refused.has(v) && !lost.has(v)), stray: r.fresh.filter((v) => lost.has(v)).map((v) => v.slice(0, -STRAY.length)) };
}

export function renderBoundary(r: BoundaryResult, o: { all?: boolean } = {}): string {
  // It names parts and reads no file: nothing was judged, so nothing passed.
  if (!r.coverage.scanned && r.status === "held") return `· boundary ${r.name}: names parts and judges none (it reads no files)`;
  const refused = new Set(r.forbidden);
  const caught = r.violations.length - r.forbidden.length - r.strays.length;
  const pairs = new Set(r.refused);
  const mark = r.status === "regressed" ? "✗" : r.status === "improved" ? "↓" : "✓";
  const out = [`${mark} boundary ${r.name}: ${r.violations.length} violation${r.violations.length === 1 ? "" : "s"}${caught || r.strays.length ? `: ${[`${r.forbidden.length} forbidden`, ...(caught ? [`${caught} allowed but in a cycle`] : []), ...(r.strays.length ? [`${r.strays.length} file${r.strays.length === 1 ? "" : "s"} in no module`] : [])].join(", ")}` : ""} (${r.fresh.length} new, ${r.fixed.length} fixed) · largest knot ${r.knot.size} file${r.knot.size === 1 ? "" : "s"}${r.knot.baseline !== undefined ? ` (baseline ${r.knot.baseline})` : ""} · ${r.coverage.scanned} file${r.coverage.scanned === 1 ? "" : "s"} read, ${r.files} of them importing, ${r.edges} imports${r.unjudged.imports ? `, ${r.unjudged.imports} of them not judged: ${r.unjudged.files} file${r.unjudged.files === 1 ? " is" : "s are"} in no module` : ""}`];
  out.push("", `  modules (→ imports, with counts; ✗ crosses a line${r.crossing.some((c) => !pairs.has(c)) ? "; ↻ allowed, but in a cycle" : ""}):`);
  for (const [a, tos] of Object.entries(r.graph).sort())
    out.push(`    ${a.padEnd(12)} → ${Object.entries(tos).sort().map(([b, n]) => `${pairs.has(`${a}>${b}`) ? "✗ " : r.crossing.includes(`${a}>${b}`) ? "↻ " : ""}${b} ${n}`).join(" · ")}`);
  for (const c of r.cycles) out.push(`  cycle: ${c.modules.join(" → ")}, by`, ...c.witness.map((w) => `    ${refused.has(w) ? "✗" : "·"} ${w}${refused.has(w) ? "  forbidden" : ""}`));
  if (r.nothing.length) out.push("", "  names nothing (fail):", ...r.nothing.map((n) => `    ${n}`));
  if (r.unassigned.length && !r.strays.length) out.push("", "  warning: in no module, though modules list files beside them (add each to a module; this does not fail):", ...r.unassigned.map((u) => `    ${u.file}${u.nearest ? ` (nearest: ${u.nearest})` : ""}`));
  const { crossed, circling, stray } = freshOf(r);
  if (crossed.length) out.push("", "  new, forbidden (fail):", ...crossed.map((v) => `    ${v}`));
  if (stray.length) out.push("", "  new, in no module (fail; add each to a module, or its folder to ignore):", ...stray.map((f) => `    ${f}`));
  if (circling.length) out.push("", `  new, allowed, but now part of a cycle above (fail): ${circling.length} import${circling.length === 1 ? "" : "s"}${o.all ? "" : " (--all lists them)"}`, ...(o.all ? circling.map((v) => `    ${v}`) : []));
  if (r.fixed.length) out.push("", "  fixed (hs boundaries --update tightens the baseline):", ...r.fixed.map((v) => `    ${v}`));
  if (o.all && r.violations.length) out.push("", "  known:", ...r.violations.map((v) => `    ${v}`));
  if (o.all && r.knot.size) out.push("", `  largest knot: ${r.knot.files.join(", ")}`);
  return out.join("\n");
}

/**
 * NS-529: the module graph as a Mermaid flowchart, from the result the check already computed. One node per module
 * (name and file count), one edge per module pair (import count); a crossing is dotted red, "✗ new" when above baseline.
 * A boundary whose allow lists make a strict ordering (every layer on its own rank) draws each module as a band.
 * Sorted, so it diffs cleanly. A picture, not a gate.
 */
export function mermaidBoundary(b: BoundaryConfig, r: BoundaryResult): string {
  const count = r.coverage.modules;
  const names = Object.keys(b.modules).sort();
  const id = new Map<string, string>();
  const used = new Set<string>();
  for (const n of names) {
    let k = `m_${n.replace(/[^A-Za-z0-9_]/g, "_")}`;
    while (used.has(k)) k += "_";
    used.add(k);
    id.set(n, k);
  }
  const label = (s: string) => s.replace(/"/g, "#quot;");
  const freshPairs = new Set(r.fresh.map((v) => v.split(" -> ")).map(([x, y]) => `${moduleOf(x!, b.modules)}>${moduleOf(y!, b.modules)}`));
  // Ranks from the allow lists: a module sits above everything it may import.
  const rank = new Map<string, number>();
  const rankOf = (n: string, seen: string[] = []): number => {
    if (rank.has(n)) return rank.get(n)!;
    if (seen.includes(n)) return 0;
    const v = Math.max(-1, ...(b.allow?.[n] ?? []).filter((d) => d in b.modules).map((d) => rankOf(d, [...seen, n]))) + 1;
    rank.set(n, v);
    return v;
  };
  for (const n of names) rankOf(n);
  const layered = names.length > 1 && !!b.allow && names.every((n) => n in b.allow!) && new Set(rank.values()).size === names.length;
  const out = ["flowchart TD"];
  const node = (n: string, pad: string) => `${pad}${id.get(n)}["${label(n)}<br/>${r.coverage.scanned ? `${count[n] ?? 0} file${count[n] === 1 ? "" : "s"}` : "not scanned"}"]`;
  if (layered) {
    for (const n of [...names].sort((x, y) => rank.get(y)! - rank.get(x)! || x.localeCompare(y))) {
      out.push(`  subgraph s_${id.get(n)!.slice(2)}["layer ${rank.get(n)}: ${label(n)}"]`, node(n, "    "), "  end");
    }
  } else for (const n of names) out.push(node(n, "  "));
  const red: number[] = [];
  let i = 0;
  for (const a of Object.keys(r.graph).sort())
    for (const c of Object.keys(r.graph[a]!).sort()) {
      const n = r.graph[a]![c]!;
      if (!id.has(a) || !id.has(c)) continue;
      if (r.crossing.includes(`${a}>${c}`)) {
        out.push(`  ${id.get(a)} -.->|"${n} ✗${freshPairs.has(`${a}>${c}`) ? " new" : ""}"| ${id.get(c)}`);
        red.push(i);
      } else out.push(`  ${id.get(a)} -->|"${n}"| ${id.get(c)}`);
      i++;
    }
  for (const k of red) out.push(`  linkStyle ${k} stroke:#d33,color:#d33`);
  return out.join("\n");
}

/** Keys of a [boundary.*] table that no gate enforces: changing them never loosens (NS-440). */
const INFORMATIONAL_KEYS = new Set(["capabilities"]);
const ENFORCED_KEYS = new Set(["modules", "allow", "files", "ignore", "types", "complete", "baseline", "language", "roots"]);

const globsOf = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const dropped = (was: string[] | undefined, now: string[] | undefined) => (was ?? []).filter((x) => !(now ?? []).includes(x));

/**
 * What a change to one boundary's table loosens, judged by what the gate enforces rather than by table equality
 * (NS-440). Loosening: the boundary removed; an allow edge added or a module's allow list dropped (no list means
 * anything goes); a module removed or a glob leaving it (to none, or to a module that allows more); an ignore added;
 * a scan list narrowed; types or complete turned off; the baseline pointer, language or roots changed; any key this function
 * does not know (conservative, named). Not loosening: files added to a module, allow edges or ignores removed,
 * informational keys, order; and (NS-767) a path leaving a module when no file is at it (`there`): it judged nothing. A
 * pattern that matches nothing yet still counts, since it would judge the next file. Pure; the baseline's contents are not visible here, so only its pointer is judged.
 */
export function boundaryLoosening(was: Partial<BoundaryConfig> | undefined, now: Partial<BoundaryConfig> | undefined, there: (path: string) => boolean = () => true): string[] {
  if (!was) return [];
  if (!now) return ["boundary removed"];
  const out: string[] = [];
  const [wm, nm, wa, na] = [was.modules ?? {}, now.modules ?? {}, was.allow ?? {}, now.allow ?? {}];
  for (const mod of Object.keys(wm)) {
    if (!(mod in nm)) {
      out.push(`module ${mod} removed`);
      continue;
    }
    for (const g of dropped(globsOf(wm[mod]), globsOf(nm[mod]))) {
      const into = Object.keys(nm).find((o) => o !== mod && globsOf(nm[o]).includes(g));
      if (!into) {
        if (/[*?[\]{}!]/.test(g) || there(g)) out.push(`module ${mod} lost ${g}`);
      }
      else if (dropped(na[into] ?? ["*"], wa[mod] ?? ["*"]).length || (!na[into] && wa[mod])) out.push(`${g} moved from ${mod} to ${into}, which allows more`);
    }
  }
  for (const mod of Object.keys(wa)) if (!(mod in na) && mod in nm) out.push(`allow list of ${mod} dropped`);
  for (const mod of Object.keys(na)) for (const to of dropped(na[mod], wa[mod])) if (mod in wa) out.push(`allow ${mod} -> ${to} added`);
  for (const g of dropped(now.ignore, was.ignore)) out.push(`ignore ${g} added`);
  if (was.files) {
    if (!now.files) out.push("files list dropped");
    else for (const f of dropped(was.files, now.files)) out.push(`files lost ${f}`);
  } else if (now.files) out.push("files list narrows the scan");
  if (was.types !== false && now.types === false) out.push("types turned off");
  if (was.complete && !now.complete) out.push("complete turned off");
  for (const k of ["baseline", "language"] as const) if (was[k] !== now[k]) out.push(`${k} changed`);
  if (JSON.stringify(was.roots ?? null) !== JSON.stringify(now.roots ?? null)) out.push("roots changed");
  const keys = new Set([...Object.keys(was), ...Object.keys(now)]);
  for (const k of keys)
    if (!ENFORCED_KEYS.has(k) && !INFORMATIONAL_KEYS.has(k) && JSON.stringify((was as Record<string, unknown>)[k]) !== JSON.stringify((now as Record<string, unknown>)[k])) out.push(`unknown key ${k} changed`);
  return out;
}
