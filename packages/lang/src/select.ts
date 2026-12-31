// Selectors: the first sentence of the needle language. A selector picks things (register items, today) by their
// fields, and reads the same in a .haystack file, on the command line and in an agent's tool call:
//
//   facet = defects and pri <= P1
//   capability in (pals, page) or tag = ux
//   not state = held and what ~ "input"
//
// Grammar:
//   expr  := and ("or" and)*
//   and   := unary ("and" unary)*
//   unary := "not" unary | "(" expr ")" | field op value | field "in" "(" value ("," value)* ")"
//   op    := = | != | < | <= | > | >= | ~        (~ contains, ignoring case)
//   value := word | "quoted words" | 'quoted words'   (an apostrophe inside a word is part of it)
//
// Priorities order as urgency: P0 < P1 < P2 < P3, so `pri <= P1` is P0 or P1. A field with several values (tags,
// needs) matches when any of them does. The last word of a path stands for it, but not in a sentence (`what`, `claim`). A selector is data: it is parsed, never evaluated as code.
//
// Where the things are rows of related tables (select-sql.ts), a selector may also step to them (NS-972):
//
//   pin.holds = 0                          some pin of it does not hold
//   pin (holds = 0 and asks = limit)       one pin is both
//   not pin.spec.state = failed            none of its pins has a spec that failed
//
//   unary := ... | step ("." step)* "." field op value | step ("." step)* "(" expr ")"

export type Value = string | string[] | undefined;
export type Fields = (field: string) => Value;

type Node =
  | { op: "or" | "and"; left: Node; right: Node }
  | { op: "not"; of: Node }
  | { op: "cmp"; field: string; cmp: string; value: string }
  | { op: "in"; field: string; values: string[] }
  | { op: "step"; to: string; where: Node };

const TOKEN = /\s*(?:(\(|\)|,)|(<=|>=|!=|=|<|>|~)|"([^"]*)"|'([^']*)'|([^\s(),=<>!~"'][^\s(),=<>!~"]*))/y;

function tokens(src: string): string[] {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < src.length) {
    if (!src.slice(at).trim()) break;
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(src);
    if (!m) throw new Error(`selector: cannot read "${src.slice(at).trim().slice(0, 20)}"`);
    // Quoted words keep a marker so "and" in quotes is a value, not a keyword.
    out.push(m[1] ?? m[2] ?? ((m[3] ?? m[4]) !== undefined ? `\u0000${m[3] ?? m[4]}` : m[5]!));
    at = TOKEN.lastIndex;
  }
  return out;
}

/** `steps`: whether a selector may step to other tables. One that reads a thing's own fields may not. */
export function parseSelector(src: string, steps = false): Node {
  const t = tokens(src);
  let k = 0;
  const peek = () => t[k];
  const next = () => {
    if (k >= t.length) throw new Error(`selector: "${src}" ends too soon`);
    return t[k++]!;
  };
  const word = (s: string | undefined) => s?.toLowerCase();
  const value = () => {
    const v = next();
    if (["(", ")", ","].includes(v)) throw new Error(`selector: expected a value, found "${v}"`);
    return v.replace(/^\u0000/, "");
  };
  const or = (): Node => {
    let left = and();
    while (word(peek()) === "or") (next(), (left = { op: "or", left, right: and() }));
    return left;
  };
  const and = (): Node => {
    let left = unary();
    while (word(peek()) === "and") (next(), (left = { op: "and", left, right: unary() }));
    return left;
  };
  const unary = (): Node => {
    if (word(peek()) === "not") return next(), { op: "not", of: unary() };
    if (peek() === "(") {
      next();
      const e = or();
      if (next() !== ")") throw new Error(`selector: a "(" is not closed in "${src}"`);
      return e;
    }
    const path = steps && !peek()?.startsWith("\u0000") ? value().toLowerCase().split(".") : [value().toLowerCase()];
    const stepped = (where: Node, to: string[]) => to.reduceRight<Node>((w, s) => ({ op: "step", to: s, where: w }), where);
    if (steps && peek() === "(") {
      next();
      const where = or();
      if (next() !== ")") throw new Error(`selector: a "(" is not closed in "${src}"`);
      return stepped(where, path);
    }
    const field = path.pop()!;
    return stepped(comparison(field), path);
  };
  const comparison = (field: string): Node => {
    const op = next();
    if (word(op) === "in") {
      if (next() !== "(") throw new Error(`selector: "${field} in" needs a list: ${field} in (a, b)`);
      const values = [value()];
      while (peek() === ",") (next(), values.push(value()));
      if (next() !== ")") throw new Error(`selector: the list after "${field} in" is not closed`);
      return { op: "in", field, values };
    }
    if (!["=", "!=", "<", "<=", ">", ">=", "~"].includes(op)) throw new Error(`selector: "${op}" is not a comparison (= != < <= > >= ~ in)`);
    return { op: "cmp", field, cmp: op, value: value() };
  };
  const tree = or();
  if (k < t.length) throw new Error(`selector: unexpected "${t[k]!.replace(/^\u0000/, "")}" in "${src}"`);
  return tree;
}

const PRI = /^p(\d)$/i;
const norm = (s: string) => s.toLowerCase().replace(/^#/, "");

/** Fields that hold sentences. In any other the last word of a path stands for it (`spec = lamp.test.ts`); in a sentence "a/b" is not b (NS-1018). */
export const PROSE: ReadonlySet<string> = new Set(["what", "said", "claim", "title", "subject", "text", "says", "why", "fault", "description"]);

/** A number as a selector reads one, written in decimal: 1e2 and 0x10 are words, here and in SQL. */
export const decimal = (s: string): number | undefined => (/^-?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : undefined);
/** What a value is ordered by: P1 is 1, a number is itself, nothing is 0; undefined for a word. */
export const ordinalOf = (s: string): number | undefined => (PRI.test(s) ? Number(PRI.exec(s)![1]) : s === "" ? 0 : decimal(s));

function compare(field: string, have: string, cmp: string, want: string): boolean {
  const h = norm(have);
  const w = norm(want);
  if (cmp === "~") return h.includes(w);
  const same = () => h === w || (!PROSE.has(field) && h.includes("/") && h.split("/").pop() === w);
  if (cmp === "=") return same();
  if (cmp === "!=") return !same();
  // Ordered: priorities by number, numbers as numbers, else words, by their characters and not by the machine's language.
  const [a, b] = [ordinalOf(h), ordinalOf(w)];
  const d = a !== undefined && b !== undefined ? a - b : h < w ? -1 : h > w ? 1 : 0;
  return cmp === "<" ? d < 0 : cmp === "<=" ? d <= 0 : cmp === ">" ? d > 0 : d >= 0;
}

export function matches(node: Node, get: Fields): boolean {
  switch (node.op) {
    case "or":
      return matches(node.left, get) || matches(node.right, get);
    case "and":
      return matches(node.left, get) && matches(node.right, get);
    case "not":
      return !matches(node.of, get);
    case "step":
      throw new Error(`selector: "${node.to}" steps to another table, and there are none here`);
    case "in": {
      const v = get(node.field);
      const have = (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(norm);
      return node.values.some((x) => have.some((h) => compare(node.field, h, "=", x)));
    }
    case "cmp": {
      const v = get(node.field);
      const have = Array.isArray(v) ? v : v === undefined ? [] : [v];
      // "!=" on a missing field is true; on a list it means none of them is the value.
      if (node.cmp === "!=") return have.every((h) => compare(node.field, h, "!=", node.value));
      return have.some((h) => compare(node.field, h, node.cmp, node.value));
    }
  }
}

/** The fields a parsed selector reads of the thing itself: none of those past a step. */
export function fieldsOf(node: Node): string[] {
  if (node.op === "step") return [];
  if ("left" in node) return [...fieldsOf(node.left), ...fieldsOf(node.right)];
  if ("of" in node) return fieldsOf(node.of);
  return [node.field];
}

/** The one unknown-field error: names the first field not in `known`, and the fields there are. */
export function unknownFields(fields: readonly string[], known: readonly string[]): void {
  const bad = fields.find((f) => !known.includes(f));
  if (bad !== undefined) throw new Error(`no field "${bad}"; the fields are ${known.join(", ")}`);
}

/** A selector, parsed once, as a predicate. With `known`, a field outside it is an error that lists the fields there are. */
export function selector(src: string, known?: readonly string[]): (get: Fields) => boolean {
  const tree = parseSelector(src);
  if (known) unknownFields(fieldsOf(tree), known);
  return (get) => matches(tree, get);
}
