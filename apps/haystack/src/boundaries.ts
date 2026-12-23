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

import { memoized } from "./gitmemo.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";

export interface BoundaryConfig {
  modules: Record<string, string | string[]>;
  allow?: Record<string, string[]>;
  /** Files scanned (default: every .ts, .tsx, .js, .mjs under the modules). */
  files?: string[];
  ignore?: string[];
  /** Count `import type` as a dependency (default true: a type is still a dependency). */
  types?: boolean;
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
  /** The files (relative to root) this one imports; a path that resolves to nothing is kept as written. */
  imports(root: string, file: string, text: string, b: BoundaryConfig): { to: string; typeOnly: boolean }[];
}

export interface Edge {
  from: string;
  to: string;
  /** The module each end belongs to (undefined: no module claims the file). */
  a?: string;
  b?: string;
}

export interface BoundaryResult {
  name: string;
  files: number;
  edges: number;
  /** Imports it says nothing of, since one side is in no module, and how many files are in none (NS-754). */
  unjudged: { imports: number; files: number };
  /** Module → module → how many file imports. */
  graph: Record<string, Record<string, number>>;
  violations: string[];
  /** Violations not in the baseline: these fail. */
  fresh: string[];
  /** Baseline violations that are gone: --update tightens. */
  fixed: string[];
  /** Module cycles, each as a path. */
  moduleCycles: string[][];
  /** Module pairs ("a>b") with at least one violation. */
  crossing: string[];
  /** The largest knot of files that import each other, and its baseline. */
  knot: { size: number; files: string[]; baseline?: number };
  status: "held" | "improved" | "regressed";
  /** NS-502: source files in a directory a module lists files from, that no module claims. A warning, never a failure. */
  unassigned: { file: string; nearest?: string }[];
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;
const EXTS = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.js"];

/** The relative imports in a source file: [specifier, type-only]. Comments are skipped; bare packages are not ours. */
export function importsOf(source: string): { spec: string; typeOnly: boolean }[] {
  let hit = imported.get(source);
  if (!hit) imported.set(source, (hit = scanImports(source)));
  return hit.map((i) => ({ ...i }));
}

const imported = new Map<string, { spec: string; typeOnly: boolean }[]>();

function scanImports(source: string): { spec: string; typeOnly: boolean }[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const out: { spec: string; typeOnly: boolean }[] = [];
  for (const m of code.matchAll(IMPORT)) {
    const spec = m[2] ?? m[3] ?? m[4];
    if (spec?.startsWith(".")) out.push({ spec, typeOnly: !!m[1] });
  }
  return out;
}

const typescript: DependencyAdapter = {
  files: "*.{ts,tsx,js,mjs}",
  // Inside a report's scope (hs stats) the two boundary checks resolve each file once (NS-521).
  imports: (root, from, text) =>
    memoized(root, `imports\0${from}\0${text}`, () =>
      importsOf(text).map(({ spec, typeOnly }) => {
        const base = resolve(root, dirname(from), spec);
        const hit = EXTS.map((e) => base + e).find((p) => existsSync(p) && !p.endsWith("/"));
        return { to: relative(root, hit ?? base), typeOnly };
      }),
    ),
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
  imports(root, from, text, b) {
    const file = (dir: string, mod: string) => {
      const base = join(dir, ...mod.split(".").filter(Boolean));
      return [`${base}.py`, join(base, "__init__.py")].find((p) => existsSync(join(root, p)));
    };
    const out: { to: string; typeOnly: boolean }[] = [];
    for (const { module, names } of pythonImportsOf(text)) {
      const dots = /^\.*/.exec(module)![0].length;
      const rest = module.slice(dots);
      // A relative import climbs from the file's package; an absolute one is found under a source root, or is not ours.
      const dirs = dots ? [join(dirname(from), ...Array(dots - 1).fill(".."))] : (b.roots ?? ["", "src"]);
      for (const dir of dirs) {
        const pkg = rest ? file(dir, rest) : join(dir, "__init__.py");
        // `from a import b` names a submodule when a/b.py exists; otherwise it names something in a itself.
        const subs = names.map((n) => file(dir, rest ? `${rest}.${n}` : n)).filter((p): p is string => !!p);
        const hits = subs.length ? subs : pkg && existsSync(join(root, pkg)) ? [pkg] : [];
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
  for (const [name, p] of Object.entries(modules)) if (globs(p).some((g) => g.match(file))) return name;
  return undefined;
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
function cycleIn(knot: string[], graph: Map<string, Set<string>>): string[] {
  const set = new Set(knot);
  const start = knot[0]!;
  const prev = new Map<string, string>();
  const queue = [start];
  while (queue.length) {
    const v = queue.shift()!;
    for (const w of graph.get(v) ?? []) {
      if (!set.has(w)) continue;
      if (w === start) {
        const path = [v];
        while (path[0] !== start) path.unshift(prev.get(path[0]!)!);
        return [...path, start];
      }
      if (!prev.has(w)) (prev.set(w, v), queue.push(w));
    }
  }
  return [...knot, start];
}

/** Every source file the boundary covers (relative to root, ignores applied). */
export async function sourceFiles(root: string, b: BoundaryConfig): Promise<Set<string>> {
  const adapter = ADAPTERS[b.language ?? "typescript"];
  if (!adapter) throw new Error(`no boundaries adapter for language "${b.language}" (known: ${Object.keys(ADAPTERS).join(", ")})`);
  const patterns = b.files ?? Object.values(b.modules).flat().map((g) => (g.endsWith("**") ? `${g}/${adapter.files}` : g));
  const ignore = (b.ignore ?? []).map((g) => new Bun.Glob(g));
  const files = new Set<string>();
  for (const p of patterns)
    for await (const f of new Bun.Glob(p).scan({ cwd: root, onlyFiles: true }))
      if (!f.includes("node_modules/") && !ignore.some((g) => g.match(f))) files.add(normalize(f));
  return files;
}

/** Every file the boundary covers, and its imports resolved to files. */
export async function importGraph(root: string, b: BoundaryConfig): Promise<Edge[]> {
  const adapter = ADAPTERS[b.language ?? "typescript"]!;
  const files = await sourceFiles(root, b);
  const edges: Edge[] = [];
  for (const from of files) {
    const text = readFileSync(join(root, from), "utf8");
    for (const { to, typeOnly } of adapter.imports(root, from, text, b)) {
      if (typeOnly && b.types === false) continue;
      edges.push({ from, to, a: moduleOf(from, b.modules), b: moduleOf(to, b.modules) });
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
    for (const g of [globs].flat()) for await (const f of new Bun.Glob(g).scan({ cwd: root, onlyFiles: true })) claimed.add(normalize(f));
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

const edgeName = (e: Edge) => `${e.from} -> ${e.to}`;

export interface BoundaryBaseline {
  violations: string[];
  knot: number;
}

export function readBaseline(root: string, b: BoundaryConfig): BoundaryBaseline | undefined {
  if (!b.baseline || !existsSync(join(root, b.baseline))) return undefined;
  return JSON.parse(readFileSync(join(root, b.baseline), "utf8")) as BoundaryBaseline;
}

export async function checkBoundary(root: string, name: string, b: BoundaryConfig): Promise<BoundaryResult> {
  const edges = await importGraph(root, b);
  const graph: BoundaryResult["graph"] = {};
  const modGraph = new Map<string, Set<string>>();
  const fileGraph = new Map<string, Set<string>>();
  const violations: string[] = [];
  for (const e of edges) {
    if (!fileGraph.has(e.from)) fileGraph.set(e.from, new Set());
    fileGraph.get(e.from)!.add(e.to);
    if (!e.a || !e.b || e.a === e.b) continue;
    (graph[e.a] ??= {})[e.b] = (graph[e.a]![e.b] ?? 0) + 1;
    if (!modGraph.has(e.a)) modGraph.set(e.a, new Set());
    modGraph.get(e.a)!.add(e.b);
    const allowed = b.allow?.[e.a];
    if (allowed && !allowed.includes(e.b)) violations.push(edgeName(e));
  }
  const moduleCycles = knots(modGraph).map((k) => cycleIn(k, modGraph));
  // An edge inside a module cycle that the allow list did not already refuse is a violation too.
  for (const cycle of moduleCycles)
    for (let k = 0; k + 1 < cycle.length; k++)
      for (const e of edges) if (e.a === cycle[k] && e.b === cycle[k + 1] && !violations.includes(edgeName(e))) violations.push(edgeName(e));
  const fileKnots = knots(fileGraph);
  const byName = new Map(edges.map((e) => [edgeName(e), e]));
  const crossing = [...new Set(violations.map((v) => byName.get(v)).filter((e): e is Edge => !!e).map((e) => `${e.a}>${e.b}`))].sort();
  const base = readBaseline(root, b);
  const known = new Set(base?.violations ?? []);
  const fresh = violations.filter((v) => !known.has(v)).sort();
  const fixed = [...known].filter((v) => !violations.includes(v)).sort();
  const knot = { size: fileKnots[0]?.length ?? 0, files: fileKnots[0] ?? [], ...(base ? { baseline: base.knot } : {}) };
  const grew = base !== undefined && knot.size > base.knot;
  return {
    name,
    files: fileGraph.size,
    edges: edges.length,
    unjudged: { imports: edges.filter((e) => !e.a || !e.b).length, files: new Set(edges.flatMap((e) => [...(e.a ? [] : [e.from]), ...(e.b ? [] : [e.to])])).size },
    graph,
    violations: violations.sort(),
    fresh,
    fixed,
    moduleCycles,
    crossing,
    knot,
    unassigned: await unassignedFiles(root, b),
    status: fresh.length || grew ? "regressed" : fixed.length || (base && knot.size < base.knot) ? "improved" : "held",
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

export function renderBoundary(r: BoundaryResult, o: { all?: boolean } = {}): string {
  // It names parts and reads no file: nothing was judged, so nothing passed.
  if (!r.files && !r.edges && r.status === "held") return `· boundary ${r.name}: names parts and judges none (it reads no files)`;
  const mark = r.status === "regressed" ? "✗" : r.status === "improved" ? "↓" : "✓";
  const out = [`${mark} boundary ${r.name}: ${r.violations.length} violation${r.violations.length === 1 ? "" : "s"} (${r.fresh.length} new, ${r.fixed.length} fixed) · largest knot ${r.knot.size} file${r.knot.size === 1 ? "" : "s"}${r.knot.baseline !== undefined ? ` (baseline ${r.knot.baseline})` : ""} · ${r.files} files, ${r.edges} imports${r.unjudged.imports ? `, ${r.unjudged.imports} of them not judged: ${r.unjudged.files} file${r.unjudged.files === 1 ? " is" : "s are"} in no module` : ""}`];
  out.push("", "  modules (→ imports, with counts; ✗ crosses a line):");
  for (const [a, tos] of Object.entries(r.graph).sort())
    out.push(`    ${a.padEnd(12)} → ${Object.entries(tos).sort().map(([b, n]) => `${r.crossing.includes(`${a}>${b}`) ? "✗ " : ""}${b} ${n}`).join(" · ")}`);
  for (const c of r.moduleCycles) out.push(`  cycle: ${c.join(" → ")}`);
  if (r.unassigned.length) out.push("", "  warning: in no module, though modules list files beside them (add each to a module; this does not fail):", ...r.unassigned.map((u) => `    ${u.file}${u.nearest ? ` (nearest: ${u.nearest})` : ""}`));
  if (r.fresh.length) out.push("", "  new (fail):", ...r.fresh.map((v) => `    ${v}`));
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
export async function mermaidBoundary(root: string, b: BoundaryConfig, r: BoundaryResult): Promise<string> {
  const files = await sourceFiles(root, b);
  const count: Record<string, number> = {};
  for (const f of files) {
    const m = moduleOf(f, b.modules);
    if (m) count[m] = (count[m] ?? 0) + 1;
  }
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
  const node = (n: string, pad: string) => `${pad}${id.get(n)}["${label(n)}<br/>${count[n] ?? 0} file${count[n] === 1 ? "" : "s"}"]`;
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
const ENFORCED_KEYS = new Set(["modules", "allow", "files", "ignore", "types", "baseline", "language", "roots"]);

const globsOf = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const dropped = (was: string[] | undefined, now: string[] | undefined) => (was ?? []).filter((x) => !(now ?? []).includes(x));

/**
 * What a change to one boundary's table loosens, judged by what the gate enforces rather than by table equality
 * (NS-440). Loosening: the boundary removed; an allow edge added or a module's allow list dropped (no list means
 * anything goes); a module removed or a glob leaving it (to none, or to a module that allows more); an ignore added;
 * a scan list narrowed; types turned off; the baseline pointer, language or roots changed; any key this function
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
  for (const k of ["baseline", "language"] as const) if (was[k] !== now[k]) out.push(`${k} changed`);
  if (JSON.stringify(was.roots ?? null) !== JSON.stringify(now.roots ?? null)) out.push("roots changed");
  const keys = new Set([...Object.keys(was), ...Object.keys(now)]);
  for (const k of keys)
    if (!ENFORCED_KEYS.has(k) && !INFORMATIONAL_KEYS.has(k) && JSON.stringify((was as Record<string, unknown>)[k]) !== JSON.stringify((now as Record<string, unknown>)[k])) out.push(`unknown key ${k} changed`);
  return out;
}
