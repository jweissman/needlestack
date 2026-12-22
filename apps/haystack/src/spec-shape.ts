// NS-677: what a change to a module changed, function by function (docs/decisions/2026-12-22-due-by-function.md).
//
// A module is compared as bun transpiles it, so types and comments do not count. Its functions are taken out one by one, each
// with the functions inside it taken out in turn; what is left, the shell, runs when the module loads. A spec that loaded the
// module is concerned by a change to the shell, and by a change to a function it ran.

import { parse } from "acorn";

interface Fn { key: string; start: number; end: number; own: string }
interface Member { key: string; name: string; owner?: string; alone: boolean }
export interface Shape {
  js: string;
  fns: Fn[];
  /** Everything outside functions but the imports, methods and top-level functions, which are compared by name. */
  shell: string;
  /** Local name to what it stands for. */
  imports: Map<string, string>;
  members: Map<string, Member>;
}

const transpilers = new Map<string, Bun.Transpiler>();
type Node = { type: string; start: number; end: number; [k: string]: any };
const HOLE = "\u00a7";

/** The module's functions and shell; throws when the text cannot be read as bun would run it. */
export function shapeOf(text: string, path: string): Shape {
  const loader = (path.match(/\.[cm]?([jt]sx?)$/)?.[1] ?? "ts") as "ts";
  if (!transpilers.has(loader)) transpilers.set(loader, new Bun.Transpiler({ loader, target: "bun" }));
  const js = transpilers.get(loader)!.transformSync(text);
  const program = parse(js, { ecmaVersion: "latest", sourceType: "module" }) as unknown as Node;
  const fns: Fn[] = [];
  const imports = new Map<string, string>();
  const members = new Map<string, Member>();
  const times = new Map<string, number>();
  const unique = (key: string) => {
    const n = (times.get(key) ?? 0) + 1;
    times.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  };
  type Range = [number, number];
  const without = ([from, to]: Range, holes: Range[], mark = HOLE) => {
    let [out, at] = ["", from];
    for (const [a, b] of holes.sort((x, y) => x[0] - y[0])) {
      out += js.slice(at, a) + mark;
      at = b;
    }
    return out + js.slice(at, to);
  };
  const said = (n: Node | undefined): string => (!n ? "" : js.slice(n.start, n.end));
  const children = (n: Node): Node[] => Object.values(n).flat().filter((x) => x && typeof x === "object" && typeof x.type === "string") as Node[];
  /** Visits what is under n; the functions directly under it go into `holes`. */
  const visit = (n: Node, path: string, holes: Range[], name?: string): void => {
    if (/Function/.test(n.type)) {
      const key = unique(`${path}/${name ?? n.id?.name ?? "=>"}`);
      const inner: Range[] = [];
      for (const c of children(n)) visit(c, key, inner);
      fns.push({ key, start: n.start, end: n.end, own: without([n.start, n.end], inner) });
      holes.push([n.start, n.end]);
      return;
    }
    const at = /^Class(Declaration|Expression)$/.test(n.type) ? `${path}/class ${n.id?.name ?? name ?? ""}` : path;
    for (const c of children(n)) {
      const named = n.type === "MethodDefinition" && c === n.value ? methodKey(n) : (n.type === "PropertyDefinition" || n.type === "Property") && c === n.value ? said(n.key) : n.type === "VariableDeclarator" && c === n.init ? said(n.id) : undefined;
      visit(c, at, holes, named);
    }
  };
  const methodKey = (n: Node) => `${n.static ? "static " : ""}${/^(method|constructor)$/.test(n.kind) ? "" : `${n.kind} `}${n.value.async ? "async " : ""}${n.value.generator ? "*" : ""}${said(n.key)}`;
  const holes: Range[] = [];
  visit(program, "", holes);

  // What is compared by name leaves the shell whole, with the blank after it.
  const out: Range[] = [];
  const take = (n: Node) => out.push([n.start, n.end + (js.slice(n.end).match(/^\s*/)?.[0].length ?? 0)]);
  const classes = (n: Node, path: string): void => {
    if (/Function/.test(n.type)) return;
    if (/^Class(Declaration|Expression)$/.test(n.type)) {
      const owner = n.id?.name as string | undefined;
      // An object's fields are made as its constructor runs, so where one is written they are part of it. (Where none is, nothing says it ran.)
      const made = (n.body.body as Node[]).find((m) => m.type === "MethodDefinition" && m.kind === "constructor");
      const maker = made && fns.find((f) => f.start === made.value.start);
      if (maker)
        for (const m of n.body.body as Node[]) {
          if (m.type !== "PropertyDefinition" || m.static || m.computed) continue;
          maker.own += `\n${said(m)}`;
          take(m);
        }
      for (const m of n.body.body as Node[]) {
        if (m.type !== "MethodDefinition" || m.computed || m.kind === "constructor" || m.key.type === "PrivateIdentifier") continue;
        const key = `${path}/${owner ?? ""}.${methodKey(m)}`;
        if (members.has(key)) continue; // said twice: the second stays in the shell
        members.set(key, { key, name: said(m.key), owner, alone: m.static && !!owner && !n.superClass });
        take(m);
      }
    }
    for (const c of children(n)) classes(c, path);
  };
  for (const n of program.body as Node[]) {
    if (n.type === "ImportDeclaration" && n.specifiers.length) {
      for (const s of n.specifiers as Node[]) imports.set(s.local.name, `${said(n.source)} ${s.type === "ImportSpecifier" ? said(s.imported) : s.type}`);
      take(n);
      continue;
    }
    const f = n.type === "ExportNamedDeclaration" ? n.declaration : n;
    if (f?.type === "FunctionDeclaration" && f.id) {
      const key = `function ${n === f ? "" : "export "}${f.async ? "async " : ""}${f.generator ? "*" : ""}${f.id.name}`;
      if (!members.has(key)) {
        members.set(key, { key, name: f.id.name, alone: false });
        take(n);
        continue;
      }
    }
    classes(n, "");
  }
  const covered = (r: Range) => out.some(([a, b]) => a <= r[0] && r[1] <= b);
  const kept = holes.filter((h) => !covered(h));
  const pieces: { at: Range; mark: string }[] = [...out.map((at) => ({ at, mark: "" })), ...kept.map((at) => ({ at, mark: HOLE }))].sort((a, b) => a.at[0] - b.at[0]);
  let [shell, from] = ["", 0];
  for (const { at, mark } of pieces) {
    shell += js.slice(from, at[0]) + mark;
    from = at[1];
  }
  return { js, fns, shell: (shell + js.slice(from)).trimEnd(), imports, members };
}

export interface Change {
  /** Why every spec that loaded the module is concerned. */
  all?: string;
  /** The functions that are not as they were, by their key in the old module. */
  fns: Set<string>;
  /** Added or removed: of concern to every spec that loaded the module if code that did not change names one (`mentions`). */
  members: Member[];
}

/** What changed from one text of a module to another. */
export function changeOf(old: Shape, now: Shape): Change {
  const change: Change = { fns: new Set(), members: [] };
  if (old.js === now.js) return change;
  if (old.shell !== now.shell) return { ...change, all: "something outside its functions" };
  for (const [local, was] of old.imports) if ((now.imports.get(local) ?? was) !== was) return { ...change, all: `what ${local} is imported from` };
  const texts = new Map(now.fns.map((f) => [f.key, f.own]));
  for (const f of old.fns) if (texts.get(f.key) !== f.own) change.fns.add(f.key);
  for (const [key, m] of old.members) if (!now.members.has(key)) change.members.push(m);
  for (const [key, m] of now.members) if (!old.members.has(key)) change.members.push(m);
  return change;
}

/** The module's text without the functions that changed: the code that is as it was. */
export function unchangedText(old: Shape, change: Change): string {
  let [out, at] = ["", 0];
  for (const f of old.fns.filter((f) => change.fns.has(f.key)).sort((a, b) => a.start - b.start)) {
    if (f.start < at) continue;
    out += `${old.js.slice(at, f.start)}\n`;
    at = f.end;
  }
  return out + old.js.slice(at);
}

const word = (w: string) => w.replace(/[^\w]/g, "\\$&");
/**
 * Whether code that did not change can reach an added or removed member. A static of a class with no parent is reached by the class's name, from inside
 * by `this`, or through a class that extends it; any other member by its name alone. A name that is no plain word is always taken to be reached.
 */
export function mentions(m: Member, unchanged: string, own: string): boolean {
  if (!/^[\w$]+$/.test(m.name)) return true;
  const edge = (s: string) => new RegExp(`(?<![\\w$])${s}(?![\\w$])`);
  if (!m.alone) return edge(word(m.name)).test(unchanged) || edge(word(m.name)).test(own);
  const owner = word(m.owner!);
  return edge(`extends\\s+${owner}`).test(unchanged) || edge(`${owner}\\s*\\??\\.\\s*${word(m.name)}`).test(unchanged) || edge(`(?:this|super)\\s*\\??\\.\\s*${word(m.name)}`).test(own) || new RegExp(`(?<![\\w$])${owner}\\s*(?:\\?\\.)?\\[`).test(unchanged);
}

/**
 * The functions that ran, from where bun says they end: `last` is the end of the last function it knows of in the module, run or not, and fixes how far its
 * positions are from the text's (it leaves out the imports). Undefined when one does not line up: then nothing is known of the module.
 */
export function ranIn(shape: Shape, last: number, ends: number[]): Set<string> | undefined {
  const out = new Set<string>();
  if (!ends.length) return out;
  const by = new Map<number, string[]>();
  let furthest = 0;
  for (const f of shape.fns) {
    by.set(f.end, [...(by.get(f.end) ?? []), f.key]);
    furthest = Math.max(furthest, f.end);
  }
  for (const end of ends) {
    const keys = by.get(end + furthest - last);
    if (!keys) return undefined;
    for (const k of keys) out.add(k);
  }
  return out;
}
