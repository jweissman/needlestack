// Which tests a change is close to (NS-1174). Imports do not lead to all it can break: a test may list a folder, and then only the package they share says
// so. And what no promise names can be a whole suite: of it, those are run that somebody careful would.

import { dirname } from "node:path";
import { costOf } from "./check.ts";

/** A package's own tests are run with a change of it where they take no longer than this, in seconds: in a repository that is one package they are the suite. */
const QUICK = 60;
const MANIFEST = /(^|\/)(package\.json|Cargo\.toml|pyproject\.toml)$/;
/** What is taken for one with no time kept. */
const UNTIMED = 2000;

/** The package a file is in, which is never the repository as a whole. */
function packageOf(file: string, packages: ReadonlySet<string>): string | undefined {
  for (let at = dirname(file); at !== "."; at = dirname(at)) if (packages.has(at)) return at;
  return undefined;
}

type Kept = { ms: ReadonlyMap<string, number>; workers: number };

/** The tests of each package that a changed file is in, where they are quick, with that file. Pure. */
export function besideTests(i: { changed: readonly string[]; tests: readonly string[]; files: Iterable<string> } & Kept): Map<string, string> {
  const packages = new Set([...i.files].flatMap((f) => (MANIFEST.test(f) && dirname(f) !== "." ? [dirname(f)] : [])));
  const out = new Map<string, string>();
  for (const [at, by] of new Map(i.changed.flatMap((f) => { const at = packageOf(f, packages); return at ? [[at, f] as const] : []; }))) {
    const own = i.tests.filter((t) => packageOf(t, packages) === at);
    if (costOf(own, new Map(own.map((t) => [t, i.ms.get(t) ?? UNTIMED])), i.workers).seconds <= QUICK) for (const t of own) out.set(t, by);
  }
  return out;
}

export interface Near { near: string[]; /** Reached through other files, and not run for it. */ further: string[] }

/** Of the tests no promise names: `reached` are those the change leads to, `beside` those of its package. Pure. */
export function nearTests(i: { changed: ReadonlySet<string>; reached: readonly string[]; beside: Iterable<string>; graph: ReadonlyMap<string, readonly string[]> }): Near {
  const near = new Set([...i.reached.filter((t) => i.changed.has(t) || i.graph.get(t)?.some((to) => i.changed.has(to))), ...i.beside]);
  return { near: [...near].sort(), further: i.reached.filter((t) => !near.has(t)) };
}
