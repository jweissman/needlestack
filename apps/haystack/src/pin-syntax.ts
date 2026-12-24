// Pin syntax (core): the text of a `- pin:` line, parsed. Atlas and pins both read it; neither imports the other for it.

export interface PinProof {
  file: string;
  test: string;
}

export interface AtlasPin {
  /** `CAPABILITY/claim-slug`, or `CAPABILITY/ID` when the pin names its own id. */
  id: string;
  claim: string;
  proofs: PinProof[];
  /** A register item named in a trailing `(ID)`. */
  item?: string;
  line?: number;
  /** Of a provider's pin alone: what the provider last said of it. hs judges the others. */
  holds?: boolean;
}

export const slug = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");

/**
 * The text after `pin:`, or an error message. An authored id (`- pin \`census-2\`: …`) names the pin instead of its
 * claim, so claims may repeat and rewording keeps the pin's history (NS-269).
 */
export function parsePin(text: string, capability: string, named?: string): Omit<AtlasPin, "line"> | string {
  if (named !== undefined && !slug(named)) return `pin id \`${named}\` has no letters or digits`;
  const arrow = /\s*(?:→|->)\s*/.exec(text);
  if (!arrow) return "pin has no → between its claim and its proof";
  const claim = text.slice(0, arrow.index).trim();
  if (!claim) return "pin has no claim";
  let rest = text.slice(arrow.index + arrow[0].length).trim();
  const ref = /\s*\(([A-Z][A-Z0-9]*-\d+)\)$/.exec(rest);
  if (ref) rest = rest.slice(0, ref.index);
  const proofs: PinProof[] = [];
  if ((rest.match(/`/g)?.length ?? 0) % 2) return "pin has an unclosed ` in its proof";
  for (const part of splitProofs(rest).map((p) => p.trim()).filter(Boolean)) {
    // The first › or > separates the file; later ones join describe blocks.
    // A name in backticks is taken literally, so it may hold ;, ›, > or end in (ID).
    const [file, ...names] = splitUnquoted(part, "›>").map((s) => s.trim());
    if (!names.length) return `proof "${part}" has no › between file and test name`;
    const test = names.map((s) => (/^`.*`$/s.test(s) ? s.slice(1, -1) : s)).join(" > ");
    if (!file || names.some((s) => !s)) return `proof "${part}" needs a file and a test name`;
    proofs.push({ file, test });
  }
  if (!proofs.length) return "pin has no proof";
  return { id: `${capability}/${slug(named ?? claim)}`, claim, proofs, item: ref?.[1] };
}

/**
 * Proofs, split on a ';' only where another proof starts after it (a file, then › or >); any other ';' belongs to
 * the test name, so `a.test.ts › first; second` is one proof (NS-201). Backticks still quote.
 */
function splitProofs(text: string): string[] {
  const parts = splitUnquoted(text, ";");
  const out: string[] = [parts[0]!];
  for (const p of parts.slice(1)) {
    if (/^\s*[^\s›>`;]+\.[A-Za-z0-9]+\s*[›>]/.test(p)) out.push(p);
    else out[out.length - 1] += `;${p}`;
  }
  return out;
}

/** Split on any of the characters in `seps` that fall outside backticks. */
function splitUnquoted(text: string, seps: string): string[] {
  const parts = [""];
  let quoted = false;
  for (const c of text) {
    if (c === "`") quoted = !quoted;
    if (!quoted && seps.includes(c)) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts;
}

/**
 * What a claim asks (NS-210), read from its words: `limit` (something never happens, is refused, or is all there is), `agreement` (two things say
 * the same), `budget` (it stays within an amount), `condition` (what happens when something is so), and `presence` (something is there or works).
 * A claim is a sentence, so its words already say this; a kind written beside each pin would be one more thing to keep true.
 */
export const ASKS = ["limit", "agreement", "budget", "condition", "presence"] as const;
export type Asks = (typeof ASKS)[number];
const WORDS: [Asks, RegExp][] = [
  ["limit", /\b(never|no|not|nothing|nobody|none|neither|nor|only|without|cannot|\w+n't|refus\w+|reject\w*|forbid\w*|den(y|ies|ied))\b/],
  ["agreement", /\b(same|match(es)?|agrees?|parity|exactly|equals?|identical|byte for byte|as git does)\b/],
  ["budget", /\b(within|at most|at least|budget|faster|slower|under \d\S*|\d+ ?(ms|s|mb|kb))\b/],
  ["condition", /\b(when|if|unless|until|after|before|fail\w*|errors?|missing|stale|gone)\b/],
];
export const asksOf = (claim: string): Asks => WORDS.find(([, words]) => words.test(claim.toLowerCase().replaceAll("\u2019", "'")))?.[0] ?? "presence";
