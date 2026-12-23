// The keys hs reads in .haystack, taken from the types that read them (NS-708): packages/protocol/src/config-keys.json, which hs lint and hsr both use.
//   bun scripts/gen-config-keys.ts           writes it
// A key maps to what is under it, `*` is any name, and true is a value hs does not look inside.

import { join } from "node:path";

export type Keys = true | { [key: string]: Keys };
const SOURCE = join(import.meta.dir, "../packages/protocol/src/config.ts");
export const FILE = join(import.meta.dir, "../packages/protocol/src/config-keys.json");

/** `text` cut at the top level on `at`, brackets and quotes kept whole. */
function parts(text: string, at: string): string[] {
  const out = [""];
  let depth = 0, quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) quote = c === quote ? "" : quote;
    else if (c === '"') quote = c;
    else if ("{[(<".includes(c)) depth++;
    else if ("}])".includes(c) || (c === ">" && text[i - 1] !== "=")) depth--;
    if (c === at && !depth && !quote) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((p) => p.trim()).filter(Boolean);
}

export function keysOf(source: string): Keys {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
  const named = new Map([...code.matchAll(/^export interface (\w+)(?: extends (\w+))? \{\n([\s\S]*?)^\}/gm)].map((m) => [m[1]!, { up: m[2], body: m[3]! }]));
  const merge = (a: Keys, b: Keys): Keys => (a === true ? b : b === true ? a : { ...a, ...b });
  const body = (text: string): Keys => {
    const out: Record<string, Keys> = {};
    for (const field of parts(text.replaceAll("\n", ";"), ";")) {
      const m = /^(?:"([^"]+)"|(\w+))\??:\s*([\s\S]+)$/.exec(field);
      if (!m) throw new Error(`config.ts: cannot read the field ${JSON.stringify(field)}`);
      out[m[1] ?? m[2]!] = type(m[3]!);
    }
    return out;
  };
  const type = (text: string): Keys => {
    const either = parts(text, "|");
    if (either.length > 1) return either.map(type).reduce(merge);
    const t = either[0]!;
    if (t.startsWith("{")) return body(t.slice(1, -1));
    const record = /^Record<string,([\s\S]+)>$/.exec(t);
    if (record) return { "*": type(record[1]!) };
    const known = named.get(t);
    return known ? merge(known.up ? type(known.up) : {}, body(known.body)) : true;
  };
  return type("HaystackConfig");
}

export const generated = async () => `${JSON.stringify(keysOf(await Bun.file(SOURCE).text()), null, 1)}\n`;
if (import.meta.main) await Bun.write(FILE, await generated());
