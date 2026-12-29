// NS-677: what a change to a module changed, function by function (docs/decisions/2026-12-22-due-by-function.md).
//
// A module is compared as bun transpiles it, so types and comments do not count. Its functions are taken out one by one, each
// with the functions inside it taken out in turn; what is left, the shell, runs when the module loads. A spec that loaded the
// module is concerned by a change to the shell, and by a change to a function it ran.


interface Fn { key: string; start: number; end: number; own: string }
export interface Member {
  key: string;
  name: string;
  owner?: string;
  /** A static of a class with no parent: the class's name is the one way to it. */
  alone: boolean;
  /** A constant or a static field that runs nothing (NS-776). Exported: whoever takes the module whole (import * as) has its value, and names nothing. */
  value?: "own" | "exported" | "static";
  /** Making its value does nothing else (NS-969). */
  quiet?: boolean;
  /** It was there before: code can hold it by another road than its name. */
  was?: boolean;
}
type Range = [number, number];
/** A name used: in which function, or none where it is as the module loads. */
export interface Use {
  fn?: string;
  /** The static or constant whose value it is part of, made as the module loads; a function inside that value too (NS-967). */
  made?: Member;
  /** What it is read from, by its last name: `a` of `a.b`, "this", or "" for anything else. */
  of?: string;
  /** What is done with it: a name is read from it, a name worked out is, or it is handed on as a value. */
  as: "read" | "computed" | "value";
  /** In a static method. */
  still?: boolean;
}
export interface Shape {
  js: string;
  fns: Fn[];
  /** Everything outside functions but the imports, methods, top-level functions and constants that run nothing, which are compared by name. */
  shell: string;
  /** Local name to what it stands for. */
  imports: Map<string, string>;
  members: Map<string, Member>;
  /** The statics and constants whose value only puts other values together (NS-969), and how: their place in the shell is marked. */
  made: Map<string, { member: Member; text: string }>;
  /** Every place a name is used, by the name; worked out when first asked. */
  uses(): Map<string, Use[]>;
}

/** Whether making this value runs none of the repository's code and reads no name of its: text, numbers, functions, lists, objects, sets and maps of them. */
const inert = (n: Node, own: (name: string) => boolean): boolean =>
  n.type === "Literal" || /^(Arrow)?FunctionExpression$/.test(n.type) ? true
  : n.type === "TemplateLiteral" ? !n.expressions.length
  : n.type === "UnaryExpression" ? /^[-+!~]$|^void$/.test(n.operator) && n.argument.type === "Literal"
  : n.type === "ArrayExpression" ? n.elements.every((e: Node | null) => !e || inert(e, own))
  : n.type === "ObjectExpression" ? n.properties.every((p: Node) => p.type === "Property" && (!p.computed || p.key.type === "Literal") && inert(p.value, own))
  : n.type === "NewExpression" ? /^(Weak)?(Map|Set)$/.test(n.callee.name ?? "") && !own(n.callee.name) && n.arguments.every((a: Node) => inert(a, own))
  : false;

/** Built-ins, and methods of theirs, that give a value and change nothing. */
const GIVES = /^(Array|Object|Math|Number|String|JSON|Boolean)$/;
const GIVEN = /^(map|filter|flatMap|join|slice|concat|includes|toSorted|toReversed|entries|keys|values|fromEntries|flat|split|trim|toLowerCase|toUpperCase|replace|replaceAll|max|min|floor|ceil|round|from|of|some|every|find|bind)$/;

/**
 * Whether making this value does nothing but put others together (NS-969): it calls built-ins that change nothing and static methods of its own class that
 * do no more, and assigns nothing. What it calls by a method's name alone, as `x.list.map`, is taken for a built-in's; one on another class is not.
 */
function composes(n: Node, own: (name: string) => boolean, methods: Map<string, Node>, asked = new Set<string>()): boolean {
  const all = (of: Node[]) => of.every((c) => composes(c, own, methods, asked));
  if (/Function/.test(n.type)) return true; // made here, and not run
  // One handed to a call is run by it.
  const run = (f: Node): boolean => (!/Function/.test(f.type) ? composes(f, own, methods, asked) : !f.async && !f.generator && all([...f.params, f.body]));
  switch (n.type) {
    case "NewExpression": return /^(Weak)?(Map|Set)$|^RegExp$/.test(n.callee.name ?? "") && !own(n.callee.name) && n.arguments.every(run);
    case "CallExpression": {
      const { object: on, property: what, computed } = n.callee;
      if (n.callee.type !== "MemberExpression" || computed || what.type !== "Identifier" || !n.arguments.every(run)) return false;
      if (on.type === "ThisExpression" || (on.type === "Identifier" && methods.has(`${on.name}.${what.name}`))) {
        const m = methods.get(on.type === "ThisExpression" ? `this.${what.name}` : `${on.name}.${what.name}`);
        if (!m) return false;
        if (asked.has(what.name)) return true;
        asked.add(what.name);
        return run(m);
      }
      if (!GIVEN.test(what.name)) return false;
      return on.type === "Identifier" ? (/^[A-Z]/.test(on.name) ? GIVES.test(on.name) && !own(on.name) : true) : composes(on, own, methods, asked);
    }
    case "AssignmentExpression": case "UpdateExpression": case "AwaitExpression": case "YieldExpression": case "TaggedTemplateExpression": case "ImportExpression": case "ClassExpression": case "ClassDeclaration": return false;
    case "UnaryExpression": return n.operator !== "delete" && all([n.argument]);
  }
  return all(childrenOf(n));
}
/** Where a value that is told apart stood in the shell. */
const MADE = "\u00b6";

const transpilers = new Map<string, Bun.Transpiler>();
type Node = { type: string; start: number; end: number; [k: string]: any };
const HOLE = "\u00a7";

/** The module's functions and shell; throws when the text cannot be read as bun would run it. */
export function shapeOf(text: string, path: string): Shape {
  const loader = (path.match(/\.[cm]?([jt]sx?)$/)?.[1] ?? "ts") as "ts";
  if (!transpilers.has(loader)) transpilers.set(loader, new Bun.Transpiler({ loader, target: "bun" }));
  const js = transpilers.get(loader)!.transformSync(text);
  // Loaded where a text is parsed: most questions compare none that was not parsed before.
  const { parse } = require("acorn") as typeof import("acorn");
  const program = parse(js, { ecmaVersion: "latest", sourceType: "module" }) as unknown as Node;
  const fns: Fn[] = [];
  const imports = new Map<string, string>();
  const members = new Map<string, Member>();
  const made: Shape["made"] = new Map();
  const fields = new Map<number, string>();
  const makes = new Map<number, Member>();
  const times = new Map<string, number>();
  const unique = (key: string) => {
    const n = (times.get(key) ?? 0) + 1;
    times.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  };
  const cut = ([from, to]: Range, holes: Range[], mark = HOLE) => {
    let [out, at] = ["", from];
    for (const [a, b] of holes.sort((x, y) => x[0] - y[0])) {
      out += js.slice(at, a) + mark;
      at = b;
    }
    return out + js.slice(at, to);
  };
  const said = (n: Node | undefined): string => (!n ? "" : js.slice(n.start, n.end));
  /** Visits what is under n; the functions directly under it go into `holes`. */
  const visit = (n: Node, path: string, holes: Range[], name?: string): void => {
    if (/Function/.test(n.type)) {
      const key = unique(`${path}/${name ?? n.id?.name ?? "=>"}`);
      const inner: Range[] = [];
      for (const c of childrenOf(n)) visit(c, key, inner);
      fns.push({ key, start: n.start, end: n.end, own: cut([n.start, n.end], inner) });
      holes.push([n.start, n.end]);
      return;
    }
    const at = /^Class(Declaration|Expression)$/.test(n.type) ? `${path}/class ${n.id?.name ?? name ?? ""}` : path;
    for (const c of childrenOf(n)) {
      const named = n.type === "MethodDefinition" && c === n.value ? methodKey(n) : (n.type === "PropertyDefinition" || n.type === "Property") && c === n.value ? said(n.key) : n.type === "VariableDeclarator" && c === n.init ? said(n.id) : undefined;
      visit(c, at, holes, named);
    }
  };
  const methodKey = (n: Node) => `${n.static ? "static " : ""}${/^(method|constructor)$/.test(n.kind) ? "" : `${n.kind} `}${n.value.async ? "async " : ""}${n.value.generator ? "*" : ""}${said(n.key)}`;
  let found: Map<string, Use[]> | undefined;
  const holes: Range[] = [];
  visit(program, "", holes);

  // What is compared by name leaves the shell whole, with the blank after it.
  const out: { at: Range; mark: string }[] = [];
  const take = (n: Node, mark = "") => out.push({ at: [n.start, n.end + (js.slice(n.end).match(/^\s*/)?.[0].length ?? 0)], mark });
  /** Whether the module gives this name a meaning of its own. */
  const own = (name: string) => new RegExp(`\\b(?:class|function\\*?|const|let|var|as)\\s+${name}\\b|[{,]\\s*${name}\\s*[,}]`).test(js);
  const classes = (n: Node, path: string): void => {
    if (/Function/.test(n.type)) return;
    if (/^Class(Declaration|Expression)$/.test(n.type)) {
      const owner = n.id?.name as string | undefined;
      // An object's fields are made as its constructor runs, so where one is written they are part of it. (Where none is, nothing says it ran.)
      const built = (n.body.body as Node[]).find((m) => m.type === "MethodDefinition" && m.kind === "constructor");
      const maker = built && fns.find((f) => f.start === built.value.start);
      const methods = new Map((n.body.body as Node[]).flatMap((m) => (m.type === "MethodDefinition" && m.static && m.kind === "method" && !m.computed ? ["this", owner].map((o) => [`${o}.${said(m.key)}`, m.value] as const) : [])));
      if (maker)
        for (const m of n.body.body as Node[]) {
          if (m.type !== "PropertyDefinition" || m.static || m.computed) continue;
          maker.own += `\n${said(m)}`;
          fields.set(m.start, maker.key);
          take(m);
        }
      for (const m of n.body.body as Node[]) {
        if (m.type === "PropertyDefinition" && m.static && !m.computed && m.key.type === "Identifier" && owner && !n.superClass) makes.set(m.start, { key: `${path}/${owner}.static ${said(m.key)}`, name: said(m.key), owner, alone: true, value: "static" });
        // A static whose value runs nothing is told as a static method is, where the class's name is the one way to it (NS-776).
        if (m.type === "PropertyDefinition" && m.static && !m.computed && m.key.type === "Identifier" && owner && !n.superClass && (!m.value || inert(m.value, own))) {
          const key = `${path}/${owner}.static ${cut([m.start, m.end], holes.filter(([a, b]) => m.start <= a && b <= m.end))}`;
          if (members.has(key)) continue;
          members.set(key, { key, name: said(m.key), owner, alone: true, value: "static" });
          makes.get(m.start)!.quiet = true;
          take(m);
          continue;
        }
        const it = m.type === "PropertyDefinition" ? makes.get(m.start) : undefined;
        if (it && !made.has(it.key) && composes(m.value, own, methods)) {
          it.quiet = true;
          made.set(it.key, { member: it, text: cut([m.start, m.end], holes.filter(([a, b]) => m.start <= a && b <= m.end)) });
          take(m, `${MADE}${it.key}${MADE}`);
          continue;
        }
        if (m.type !== "MethodDefinition" || m.computed || m.kind === "constructor" || m.key.type === "PrivateIdentifier") continue;
        const key = `${path}/${owner ?? ""}.${methodKey(m)}`;
        if (members.has(key)) continue; // said twice: the second stays in the shell
        members.set(key, { key, name: said(m.key), owner, alone: m.static && !!owner && !n.superClass });
        take(m);
      }
    }
    for (const c of childrenOf(n)) classes(c, path);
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
    // A constant whose value runs nothing is told by its name and value (NS-776): new, gone or changed, it concerns whoever names it, and not all who loaded
    // the module. bun joins neighbours into one statement, so each is looked at alone, and the others are written as if each had its own.
    if (f?.type === "VariableDeclaration" && f.kind === "const" && !/\bclass\b/.test(said(f))) {
      const open = n === f ? "" : "export ";
      let rest = "";
      for (const d of f.declarations as Node[]) {
        if (d.id.type === "Identifier") makes.set(d.start, { key: `const ${d.id.name}`, name: d.id.name, alone: false, value: n === f ? "own" : "exported" });
        const text = cut([d.start, d.end], holes.filter(([a, b]) => d.start <= a && b <= d.end));
        const key = `const ${open}${text}`;
        if (d.id.type === "Identifier" && d.init && inert(d.init, own)) members.set(key, { key, name: d.id.name, alone: false, value: n === f ? "own" : "exported" }), (makes.get(d.start)!.quiet = true);
        else if (d.id.type === "Identifier" && d.init && !open && !made.has(`const ${d.id.name}`) && composes(d.init, own, new Map())) {
          makes.get(d.start)!.quiet = true;
          made.set(`const ${d.id.name}`, { member: makes.get(d.start)!, text });
          rest += `${MADE}const ${d.id.name}${MADE}\n`;
        } else rest += `${open}const ${text};\n`;
      }
      take(n, rest);
      continue;
    }
    classes(n, "");
  }
  const covered = (r: Range) => out.some(({ at: [a, b] }) => a <= r[0] && r[1] <= b);
  const kept = holes.filter((h) => !covered(h));
  const pieces: { at: Range; mark: string }[] = [...out, ...kept.map((at) => ({ at, mark: HOLE }))].sort((a, b) => a.at[0] - b.at[0]);
  let [shell, from] = ["", 0];
  for (const { at, mark } of pieces) {
    shell += js.slice(from, at[0]) + mark;
    from = at[1];
  }
  return { js, fns, shell: (shell + js.slice(from)).trimEnd(), imports, members, made, uses: () => (found ??= usesIn(program, new Map(fns.map((f) => [`${f.start} ${f.end}`, f.key])), fields, makes)) };
}

/** Every use of a name in a module, and in which function. What declares one is no use of it: the key of a method or a field, and an import. */
function usesIn(program: Node, keys: Map<string, string>, fields: Map<number, string>, makes: Map<number, Member>): Map<string, Use[]> {
  const out = new Map<string, Use[]>();
  const nameOf = (n: Node): string => (n.type === "Identifier" ? n.name : n.type === "ThisExpression" ? "this" : n.type === "MemberExpression" && !n.computed ? nameOf(n.property) : "");
  const walk = (n: Node, fn: string | undefined, as: Use["as"], of?: string, made?: Member): void => {
    const put = (name: string) => void (out.get(name) ?? out.set(name, []).get(name)!).push({ fn, made, as, of, still: !!fn && /\/static [^/]*/.test(fn) });
    const go = (c: Node | null | undefined, how: Use["as"] = "value", from?: string) => void (c && walk(c, fn, how, from, made));
    if (/Function/.test(n.type)) fn = keys.get(`${n.start} ${n.end}`) ?? fn;
    switch (n.type) {
      case "Identifier": return put(n.name);
      case "ThisExpression": return put("this");
      // A whole text can be a name in brackets; prose with the word in it cannot.
      case "Literal": return void (typeof n.value === "string" && n.value !== "this" && put(n.value)); // the word is not the keyword (NS-968)
      case "TemplateLiteral": if (!n.expressions.length) put(n.quasis[0].value.cooked ?? ""); break;
      case "ImportDeclaration": return;
      case "ExportNamedDeclaration": case "ExportAllDeclaration": return go(n.declaration);
      case "MemberExpression":
        go(n.object, n.computed && n.property.type !== "Literal" ? "computed" : "read");
        return void (n.computed ? go(n.property, "value", nameOf(n.object)) : walk(n.property, fn, as, nameOf(n.object), made));
      // new X, and x instanceof X, hand X to nobody.
      case "NewExpression": go(n.callee, "read"); return n.arguments.forEach((a: Node) => go(a));
      case "BinaryExpression": go(n.left); return go(n.right, n.operator === "instanceof" ? "read" : "value");
      case "CallExpression": {
        go(n.callee);
        // this.a.bind(this): the method it is handed to is this class's own, whose text says what it reads.
        const to = n.callee, own = to.type === "MemberExpression" && /^(bind|call|apply)$/.test(to.property.name ?? "") && to.object.type === "MemberExpression" && to.object.object.type === "ThisExpression";
        return n.arguments.forEach((a: Node, i: number) => go(a, own && !i && a.type === "ThisExpression" ? "read" : "value"));
      }
      case "ClassDeclaration": case "ClassExpression": go(n.superClass); return go(n.body);
      case "MethodDefinition": if (n.computed) go(n.key); return go(n.value);
      case "PropertyDefinition": if (n.computed) go(n.key); fn = fields.get(n.start) ?? fn; return void (n.value && walk(n.value, fn, "value", undefined, makes.get(n.start) ?? made));
      case "FunctionDeclaration": case "FunctionExpression": n.params.forEach((x: Node) => go(x)); return go(n.body);
      case "VariableDeclarator": if (n.id.type !== "Identifier") go(n.id); made = makes.get(n.start) ?? made; return go(n.init);
    }
    for (const c of childrenOf(n)) go(c);
  };
  walk(program, undefined, "value");
  return out;
}
const childrenOf = (n: Node): Node[] => Object.values(n).flat().filter((x) => x && typeof x === "object" && typeof x.type === "string") as Node[];

export interface Change {
  /** Why every spec that loaded the module is concerned. */
  all?: string;
  /** The functions that are not as they were, by their key in the old module, and those that name a member that came, went or has another value. */
  fns: Set<string>;
  /** Added, removed or of another value: of concern too to a spec that ran code of another module that can reach one (`readersOf`). */
  members: Member[];
  /** Values put together otherwise than they were, new or gone: of concern to whoever has one, there or through what is made of it (`flowOf`). */
  made: Member[];
}

/** What changed from one text of a module to another. */
export function changeOf(old: Shape, now: Shape): Change {
  const change: Change = { fns: new Set(), members: [], made: [] };
  if (old.js === now.js) return change;
  // One that came or went leaves no mark to compare; those that stayed must stand in the order they did, since each may be made of those before it.
  const bare = (s: Shape, other: Shape) => s.shell.replace(new RegExp(`${MADE}([^${MADE}]*)${MADE}\\n?`, "g"), (mark, key) => (other.made.has(key) ? mark : ""));
  if (bare(old, now).trimEnd() !== bare(now, old).trimEnd()) return { ...change, all: "something outside its functions" };
  for (const [local, was] of old.imports) if ((now.imports.get(local) ?? was) !== was) return { ...change, all: `what ${local} is imported from` };
  const texts = new Map(now.fns.map((f) => [f.key, f.own]));
  for (const f of old.fns) if (texts.get(f.key) !== f.own) change.fns.add(f.key);
  for (const [key, { member }] of new Map([...now.made, ...old.made])) if (old.made.get(key)?.text !== now.made.get(key)?.text) change.made.push({ ...member, was: true });
  const gone = [...old.members.values()].filter((m) => !now.members.has(m.key));
  change.members = [...gone.map((m) => ({ ...m, was: true })), ...[...now.members.values()].filter((m) => !old.members.has(m.key))];
  const followed = new Set<string>();
  for (const m of change.members) {
    if (m.was && m.value === "exported") return { ...change, all: `the value of ${m.name}, which it exports` };
    // Here it can be reached by `this` too, so its name alone tells: the functions with it are as changed as it is.
    const here = readersOf(m, old, true);
    // What names it as the module loads makes another value of it: that one is followed to whoever has it.
    const uses = here === "loading" && m.value ? usesOf(m, old, true) : "loading";
    if (uses !== "loading" && uses.every((u) => u.fn || u.made)) {
      if (!change.made.some((x) => x.name === m.name && x.owner === m.owner)) change.made.push({ ...m, was: true });
      followed.add(m.key);
      continue;
    }
    if (here === "loading") return { ...change, all: `${m.name}, which code that did not change names` };
    for (const f of here) change.fns.add(f);
  }
  change.members = change.members.filter((m) => m.value !== "own" && !followed.has(m.key)); // no other module can name it
  return change;
}

/** What the language calls with no word of it. */
const CALLED = /^(toString|valueOf|toJSON|then|constructor)$/;

/**
 * The code of a module, as it was, that can reach a member which came, went or has another value (NS-776): the functions that name it or hand its class
 * on, or "loading" when code outside them does, which runs where the module is loaded. `home`: this is the member's own module, where `this` can be its class.
 * A name that is no plain word, and one the language itself calls, is always taken to be reached.
 */
export function readersOf(m: Member, shape: Shape, home = false): string[] | "loading" {
  const by = usesOf(m, shape, home);
  return by === "loading" || by.some((u) => !u.fn) ? "loading" : [...new Set(by.map((u) => u.fn!))];
}

/** The places in a module that can reach a member; "loading" where they cannot be told. */
export function usesOf(m: Member, shape: Shape, home = false): Use[] | "loading" {
  if (!/^[\w$]+$/.test(m.name) || (!m.alone && CALLED.test(m.name))) return "loading";
  const called = m.alone && !home ? m.owner! : m.name;
  if (!shape.js.includes(called) && !(m.alone && home)) return [];
  // Taken by another name, it is not known where it is used.
  if ([...shape.js.matchAll(/\b(?:import|export)\s*\{[^}]*\}/g)].some(([l]) => new RegExp(`(?<![\\w$])${(m.owner && m.alone ? m.owner : m.name).replace(/\$/g, "\\$")}\\s+as\\b`).test(l))) return "loading";
  const uses = shape.uses(), at = (name: string) => uses.get(name) ?? [];
  const by = !m.alone || home ? [...at(m.name)] : at(m.name).filter((u) => u.of === m.owner);
  if (m.alone) {
    // A class of the module's own by that name is another class: only one read from something else (a.Name) can be this one.
    const other = !home && new RegExp(`^(?:export )?class ${m.owner!.replace(/\$/g, "\\$")}(?![\\w$])`, "m").test(shape.js);
    const its = at(m.owner!).filter((u) => !other || u.of !== undefined);
    if (other && !its.length) return [];
    // Its class handed on, or a name worked out read from it. What is new can only be missed by code that says its name somewhere.
    const held = [...its, ...(home ? [...at("this").filter((u) => u.still || !u.fn), ...at("constructor").filter((u) => u.of !== undefined)] : [])];
    by.push(...held.filter((u) => u.as === "computed" || (u.as === "value" && (m.was || at(m.name).length > 0 || !u.fn))));
  }
  return by;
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
