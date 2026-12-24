// Which file leads to which, over the whole repository (NS-825): what each code file imports, and the files whose path it writes in quotes. A
// boundary's own graph (boundaries.ts) judges the files it names; this one only says how a change is reached, for hs assess and hs repo at-stake.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { importGraph, type BoundaryConfig } from "./boundaries.ts";
import { indexZ, memoized, statusLines, statusZ } from "./gitmemo.ts";
import { kindOf } from "./source-reads.ts";

export interface Lead {
  from: string;
  to: string;
  /** import: it is imported, by a path or by the name of a package kept here; types: of its types alone; names: its path is in quotes. */
  how: "import" | "types" | "names";
}

const TS = /\.(?:[mc]?[jt]s|[jt]sx)$/;
const OURS = /(^|\/)(node_modules|dist)\//;

/** What a file's text puts in quotes that can lead somewhere: a path with a folder and an ending, or the name of a package. */
const quoted = (text: string): string[] => [
  ...new Set([
    ...[...text.matchAll(/["'`]((?:[\w.@-]+\/)+[\w.-]+\.\w{1,8})["'`]/g)].map((m) => m[1]!.replace(/^\.\//, "")),
    ...[...text.matchAll(/(?:\bfrom|\bimport\(?|\brequire\()\s*["']((?:@[\w.-]+\/)?[A-Za-z][\w.-]*(?:\/[\w./-]+)?)["']/g)].map((m) => `package ${m[1]!}`),
  ]),
];

/** The packages this repository keeps, by name: the folder of each, and the file its name alone leads to. */
function packagesOf(root: string, paths: string[]): Map<string, { dir: string; entry?: string }> {
  const out = new Map<string, { dir: string; entry?: string }>();
  for (const path of paths) {
    if (!/(^|\/)package\.json$/.test(path) || path === "package.json") continue;
    try {
      const said = JSON.parse(readFileSync(join(root, path), "utf8")) as { name?: string; main?: string; module?: string; exports?: unknown };
      if (!said.name) continue;
      const first = (e: unknown): string | undefined => (typeof e === "string" ? e : e && typeof e === "object" ? first((e as Record<string, unknown>)["."] ?? Object.values(e)[0]) : undefined);
      const dir = dirname(path);
      const entry = [first(said.exports), said.module, said.main, "src/index.ts", "index.ts", "index.js"].filter((e) => typeof e === "string").map((e) => normalize(join(dir, e!))).find((e) => existsSync(join(root, e)));
      out.set(said.name, { dir, ...(entry ? { entry } : {}) });
    } catch {
      // Not a package file that can be read: nothing is known by its name.
    }
  }
  return out;
}

/** Every file git has here, edited or new ones too. */
const here = (root: string): string[] => [...new Set([...indexZ(root).map(([path]) => path), ...statusLines(statusZ(root) ?? "").filter((l) => l.startsWith("?")).map((l) => l.slice(3))])].filter((p) => !OURS.test(p));

/** Asked once by a command, whoever asks. */
export const leadsOf = (root: string): Promise<Lead[]> => memoized(root, "leads", () => read(root));

async function read(root: string): Promise<Lead[]> {
  const paths = here(root);
  const there = new Set(paths);
  const packages = packagesOf(root, paths);
  const out: Lead[] = [];
  const add = (from: string, to: string, how: Lead["how"]) => void (to !== from && out.push({ from, to, how }));
  const each = (from: string, found: string[]) => {
    for (const f of found) {
      if (f.startsWith("package ")) {
        const [, name, rest] = /^package ((?:@[^/]+\/)?[^/]+)(?:\/(.*))?$/.exec(f) ?? [];
        const p = name ? packages.get(name) : undefined;
        const to = p && (rest ? ["", ".ts", ".tsx", ".js", "/index.ts"].map((e) => normalize(join(p.dir, rest + e))).find((x) => there.has(x)) : p.entry);
        if (to) add(from, to, "import");
      } else {
        const to = [f, normalize(join(dirname(from), f))].find((x) => there.has(x));
        if (to) add(from, to, "names");
      }
    }
  };
  const graph = (language: string, files: string[], of?: typeof quoted) =>
    files.length ? importGraph(root, { language, modules: {} } as BoundaryConfig, new Set(files), () => undefined, of && { name: "leads", by: `${of}`, reads: of, each }) : Promise.resolve([]);
  const edges = [...(await graph("typescript", paths.filter((p) => TS.test(p)), quoted)), ...(await graph("python", paths.filter((p) => p.endsWith(".py"))))];
  for (const e of edges) add(e.from, e.to, e.types ? "types" : "import");
  return out;
}

/** Code this cannot follow: no reader of its imports. */
export const unfollowed = (path: string): boolean => /^(code|test)$/.test(kindOf(path)) && !TS.test(path) && !path.endsWith(".py");
