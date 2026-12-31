// --compact (NS-1104): the same answer as --json, for a reader who pays by the word. Of hs landing --json, 416 KB, all but 2 % is one list; white space was a third of it, and empty
// fields a hundredth. So it is lists that are cut, and never silently: what was left out is counted under hs.left_out by its place, and --json has it all. An empty field stays, for
// "none" and "not said" are two answers.

/** A list keeps this many, and one inside a list fewer: a tree would keep five times five of them at every step. */
const FIRST = 5;
const WITHIN = 2;
/** In a list a sentence is there to be recognised; what was asked for by name is said whole. */
const SAID = 160;

export interface Compacted {
  value: unknown;
  /** How many entries of each list are not here, by its place: { "flow.opened": 90 }. */
  left: Record<string, number>;
}

/** A history, as landings are kept: what is wanted of it is its end. */
const oldestFirst = (v: unknown[]) => {
  const at = (x: unknown) => (x as { at?: unknown } | null)?.at;
  const [a, b] = [at(v[0]), at(v.at(-1))];
  return typeof a === "string" && typeof b === "string" && a < b;
};

export function compacted(value: unknown): Compacted {
  const left: Record<string, number> = {};
  const go = (v: unknown, at: string, inList: boolean): unknown => {
    if (typeof v === "string") return inList && v.length > SAID ? `${v.slice(0, SAID - 1)}…` : v;
    if (Array.isArray(v)) {
      const most = inList ? WITHIN : FIRST;
      if (v.length > most) left[at || "rows"] = (left[at || "rows"] ?? 0) + v.length - most;
      return (oldestFirst(v) ? v.slice(-most) : v.slice(0, most)).map((x) => go(x, at, true));
    }
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x, at ? `${at}.${k}` : k, inList)]));
    return v;
  };
  return { value: go(value, "", false), left };
}

/** One printed JSON answer, on one line, with what was left out said in its envelope where it has one. What is no JSON is given back as it came. */
export function compactText(text: string): string {
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    return text;
  }
  if (!read || typeof read !== "object" || Array.isArray(read)) return JSON.stringify(read); // every list an answer has is in an object: envelope.ts
  // The envelope is not cut: what could not be read (hs.gaps) is never what is left out.
  const { hs, ...rest } = read as { hs?: object };
  const { value, left } = compacted(rest);
  const said = { ...hs, ...(Object.keys(left).length ? { left_out: left } : {}) };
  return JSON.stringify({ ...(Object.keys(said).length ? { hs: said } : {}), ...(value as object) });
}
