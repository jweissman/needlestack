// NS-967: whom a change to a data file concerns, where modules import it (docs/decisions/2026-12-22-due-by-function.md).
//
// An engine that imports its data loads every file of it before any test, so "whoever loaded it" is everyone. What a module does with the import is in
// its text: a function names it, or a static or a constant is made of it as the module loads, and then whoever names that one has it, there or elsewhere.

import { posix } from "node:path";
import { usesOf, type Member, type Shape, type Use } from "./spec-shape.ts";

/** A module as some spec loaded it. */
export interface Loaded {
  path: string;
  text: string;
  /** Undefined when it cannot be taken apart. */
  shape(): Shape | undefined;
}
/** What of a module a change reaches: these functions, each by the name it reaches them through, or whoever loaded the module. */
export type Reached = Map<string, string> | string;

/** A file asked for by a name worked out as it runs. A method called import is none: something reads it from an object, or a body follows it. */
const WORKS = /(?<![.\w$])(?:import|require)\((?!\s*["'][^"']*["']\s*[,)])(?![^()]*\)\s*\{)/;

const quoted = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where a module's text names the data file at `data`: undefined when it does not import it, "loading" when it takes it by a road that is not followed. */
function importsOf(at: string, js: string, shape: Shape, data: string): { name: string; use: Use }[] | "loading" | undefined {
  const base = quoted(posix.basename(data));
  if (new RegExp(`\\b(?:import|require|resolve)\\s*\\([^)]*${base}|\\bexport\\b[^;"'\`]*\\bfrom\\s*["'][^"']*${base}|\\bimport\\s*["'][^"']*${base}`).test(js)) return "loading";
  const out: { name: string; use: Use }[] = [];
  let found = false;
  for (const [name, what] of shape.imports) {
    const from = /^["'](.*)["'] /.exec(what)?.[1];
    if (!from?.includes(posix.basename(data))) continue;
    // By an alias it is not known which file is meant: taken for this one.
    if (/^\.\.?\//.test(from) && posix.join(posix.dirname(at), from) !== data) continue;
    found = true;
    if (new RegExp(`\\bexport\\s*\\{[^}]*(?<![\\w$])${quoted(name)}(?![\\w$])`).test(js)) return "loading";
    for (const use of shape.uses().get(name) ?? []) out.push({ name, use });
  }
  return found ? out : undefined;
}

/**
 * What a change to a data file, or to values that modules make (NS-969), reaches in each of these modules, and which of them import it. A module that asks for a file by a name it works out may
 * have it too, and is taken to.
 */
export function flowOf(data: string | { m: Member; home: string }[], modules: Loaded[]): { importers: Set<Loaded>; reached: Map<Loaded, Reached> } {
  const importers = new Set<Loaded>();
  const reached = new Map<Loaded, Reached>();
  const todo: { m: Member; home: string }[] = [];
  const met = new Set<string>();
  // Making one of these does nothing else, so one that nobody has concerns nobody.
  const quiet = new Set(typeof data === "string" ? [] : data.map(({ m }) => m));
  const land = (at: Loaded, name: string, use: Use) => {
    const by = reached.get(at);
    if (typeof by === "string") return;
    // From a change to code, only what puts values together is followed: making another may hand this one on (NS-969).
    if (use.made && use.made.value !== "exported" && (typeof data === "string" || use.made.quiet)) {
      const key = `${at.path} ${use.made.key}`;
      if (!met.has(key)) met.add(key), todo.push({ m: { ...use.made, was: true }, home: at.path });
    } else if (use.fn) by ? by.set(use.fn, name) : reached.set(at, new Map([[use.fn, name]]));
    else reached.set(at, name);
  };
  if (typeof data !== "string") for (const from of data) met.add(`${from.home} ${from.m.key}`), todo.push(from);
  else for (const at of modules) {
    // Asked of the text first, comments and types and all, since taking a module apart costs more.
    if (!WORKS.test(at.text) && !at.text.includes(posix.basename(data))) continue;
    const shape = at.shape();
    const has = shape && !WORKS.test(shape.js) ? importsOf(at.path, shape.js, shape, data) : "loading";
    if (!has) continue;
    importers.add(at);
    if (has === "loading") reached.set(at, data);
    else for (const { name, use } of has) land(at, name, use);
  }
  for (let next = todo.pop(); next; next = todo.pop()) {
    const { m, home } = next;
    let read = false;
    for (const at of modules) {
      const here = at.path === home;
      // No other module can name a constant that is not exported.
      if ((!here && !m.alone) || !at.text.includes(here ? m.name : m.owner!)) continue;
      const shape = at.shape();
      const uses = shape ? usesOf(m, shape, here) : "loading";
      if (uses === "loading") read = true, reached.set(at, m.name);
      else for (const use of uses) read = true, land(at, m.name, use);
    }
    // Made, and read by nobody: it is made for what making it does.
    if (!read && !quiet.has(m)) for (const at of modules) if (at.path === home) reached.set(at, m.name);
  }
  return { importers, reached };
}
