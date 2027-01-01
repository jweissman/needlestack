// NS-484: a failure says the claim, the reason and where (docs/design/2026-12-11-output.md §2). One render for verify, gate,
// pins, ratchets and land: a verdict that counts what broke, then each failure as the claim in the repository's words, one
// clause of reason, and the ID as an aside. Wording and layout only: what is judged, and every --json field, stay as they were.

import { failsWithWhy } from "./flakes.ts";

// The fields of PinResult (pin-verdict.ts) and RatchetResult (ratchet-verdict.ts) a failure line reads, declared here so anatomy imports nothing
// from execute (which imports anatomy): no import knot (NS-502 assigned anatomy to core; the layer check counts type imports).
type PinResult = { name: string; description?: string; detail: string[]; error?: string; proof?: "reference" | "runner" | "provider" };
type RatchetResult = {
  stale?: true;
  name: string; status: string; compare: string; reading?: number; baseline?: number; detail?: string; existence?: boolean;
  file?: string; line?: number; provider?: string; failed?: { task: string; fails: string[]; why?: string[] };
};

export interface Failure {
  /** ✗ the claim does not hold; ? hs could not judge it. */
  mark: "✗" | "?";
  /** The claim in the repository's own words. */
  claim: string;
  /** One clause a person can act on ("its test is gone: FILE › TEST"). */
  reason?: string;
  /** The ID, shown as an aside: `pin NAME`, `ratchet NAME`, `NS-12`. */
  id?: string;
  /** Further lines under the reason (a failing test's own output). */
  more?: string[];
}

/** The last readings of this process, so a verdict's one-line words can be said with the claim and the detail behind them. */
const seen = { pins: new Map<string, PinResult>(), ratchets: new Map<string, RatchetResult>(), places: (_: string): string | undefined => undefined };
export const notePins = (pins: PinResult[]) => void pins.forEach((p) => seen.pins.set(p.name, p));
export const noteRatchets = (rs: RatchetResult[]) => void rs.forEach((r) => seen.ratchets.set(r.name, r));

/**
 * NS-720: where the repository still names an ID that disappeared (FILE:LINE), so its source is not searched for by hand. `look` searches the whole tree, 2.4 s on a large
 * one, so it is asked once and only by a page that shows what disappeared (NS-1090).
 */
export function notePlaces(look: () => Map<string, string>): void {
  let found: Map<string, string> | undefined;
  const before = seen.places;
  seen.places = (id) => (found ??= look()).get(id) ?? before(id);
}

const first = (s: string) => s.split("\n")[0]!;

/** Why a pin does not hold, as one clause. */
export function pinReasonWords(detail: string[], error?: string, proof?: string): string {
  if (error) return `could not run: ${first(error)}`;
  // A command that printed nothing has nothing to quote.
  const out = detail.filter((d) => d.trim()).map((d) => {
    let m = d.match(/^(.+) declares no test named "(.*)"$/s);
    if (m) return `its test is gone: ${m[1]} › ${m[2]}`;
    m = d.match(/^(.+) does not exist$/);
    if (m) return `its test file is gone: ${m[1]}`;
    m = d.match(/^"(.*)" is skip, todo or failing$/s);
    if (m) return `its test is switched off: ${m[1]}`;
    m = d.match(/^"(.*)" failed on its last run(?:: (.*) runs it again)?/s);
    if (m) return `its test failed: ${m[1]}${m[2] ? ` (again: ${m[2]})` : ""}`;
    m = d.match(/^(.+) is quarantined(?:: (.*))?$/s);
    if (m) return `its test file is quarantined: ${m[1]}${m[2] ? ` (${m[2]})` : ""}`;
    return proof === "runner" ? `its command failed: ${first(d.trim()).trim()}` : first(d);
  });
  return out.length ? [...new Set(out)].slice(0, 3).join("; ") : proof === "runner" ? "its command failed, and printed nothing" : "its proof does not hold";
}

/** NS-480: a provider's census ID that is no longer given, read from its fault line (providers.ts takeCensus). */
export function censusGone(line: string): { provider: string; kind: string; path: string; ids: string[]; more: number } | undefined {
  const m = line.match(/provider (\S+): (\d+) (items|pins|capabilities|ratchets) in (\S+) are missing: (.*?)(?: and (\d+) more)? \(retire /s);
  return m ? { provider: m[1]!, kind: m[3]!, path: m[4]!, ids: m[5]!.split(", "), more: Number(m[6] ?? 0) } : undefined;
}

/** The next steps for a disappearance: restore it in its source, or retire it by editing the census (hs has no command for that). */
export function censusNext(g: { ids: string[]; more: number; path: string }): string[] {
  const few = g.ids.length + g.more <= 3;
  return [`restore ${few ? g.ids.join(", ") : "the missing IDs"} in ${few && g.ids.length === 1 ? "its" : "their"} source`, `or retire ${few && g.ids.length === 1 ? "it" : "them"} by removing ${few && g.ids.length === 1 ? "it" : "them"} from ${g.path}`];
}

export const SHOWN = 3;

function censusFailures(g: NonNullable<ReturnType<typeof censusGone>>): Failure[] {
  const out: Failure[] = g.ids.slice(0, SHOWN).map((id) => ({ mark: "✗" as const, claim: `${id} disappeared from provider ${g.provider}`, id: `census ${g.path}`, ...((at) => (at ? { reason: `still named at ${at}` } : {}))(seen.places(id)) }));
  const rest = g.ids.length - SHOWN + g.more;
  if (rest > 0) out.push({ mark: "✗", claim: `+${rest} more disappeared from provider ${g.provider}`, id: `census ${g.path}` });
  return out;
}

function pinFailure(line: string, dflt: Failure["mark"]): Failure[] {
  const gones = line.split(/; (?=provider \S+: )/).map(censusGone);
  if (gones.length && gones.every(Boolean)) return gones.flatMap((g) => censusFailures(g!));
  return [pinFailureOne(line, dflt)];
}

function pinFailureOne(line: string, dflt: Failure["mark"]): Failure {
  const m = line.match(/^(?:pin: )?(\S+) (does not hold|was not judged|has a stale run|was never run)(?:: (.*))?$/s);
  if (!m) return { mark: dflt, claim: line.replace(/^pin: /, "") };
  const [, name, how, rest] = m as unknown as [string, string, string, string | undefined];
  const p = seen.pins.get(name);
  // A pin with no claim of its own is its name: said once, not twice.
  const claim = p?.description || `pin ${name}`;
  const id = p?.description ? `pin ${name}` : undefined;
  if (how !== "does not hold" && !(how === "was not judged" && p)) return { mark: "?", claim, id, reason: `${how}${rest ? `: ${rest}` : ""}` };
  if (p) return { mark: p.error ? "?" : "✗", claim, id, reason: pinReasonWords(p.detail, p.error, p.proof) };
  return { mark: dflt, claim, id, ...(rest ? { reason: rest } : {}) };
}

function ratchetFailure(line: string, dflt: Failure["mark"]): Failure {
  const m = line.match(/^(?:ratchet: )?(\S+) (regressed|must stay at zero|could not be measured|was not measured)/);
  const name = m?.[1];
  const r = name ? seen.ratchets.get(name) : undefined;
  // A landing gates its batch and then the trunk: what was seen last may be the trunk's reading, and the line is the batch's (NS-1075).
  const other = r && / regressed /.test(line) && r.status !== "error" && !line.includes(` ${r.baseline} → ${r.reading} `);
  if (!m || !r || other) return { mark: dflt, claim: line.replace(/^ratchet: /, ""), ...(name ? { id: `ratchet ${name}` } : {}) };
  const id = `ratchet ${r.name}`;
  const held = r.file ? `held at ${r.file}:${r.line} by provider ${r.provider}` : undefined;
  if (r.status === "error") return { mark: "?", claim: `${r.name} ${r.stale ? "was not" : "could not be"} measured`, id, reason: first(r.detail || "it printed nothing") };
  if (r.existence) return { mark: "✗", claim: `${r.name} must stay at zero, found ${r.reading}`, id };
  const up = r.compare !== "nondecreasing";
  const claim = `${r.name} ${up ? "rose" : "fell"} ${r.baseline} → ${r.reading}, and may only ${up ? "fall" : "rise"}`;
  // NS-472: a count read from a task that failed says what failed.
  const fails = r.failed?.fails.map((l) => l.trim()) ?? [];
  const broke = r.failed ? `${r.failed.task} failed: ${fails.slice(0, 3).join(" | ")}${fails.length > 3 ? ` (+${fails.length - 3} more)` : ""}` : undefined;
  // NS-1062: where it is known what each expected and got, that is said: on CI the count is read before the suite is judged, and nothing else says it.
  const why = r.failed?.why ?? [];
  if (!held && why.some(Boolean)) return { mark: "✗", claim, id, reason: `${r.failed!.task} failed`, more: failedLines(fails.map((line, i) => ({ line, ...(why[i] ? { why: why[i] } : {}) }))) };
  const reason = held ?? broke;
  return { mark: "✗", claim, id, ...(reason ? { reason } : {}) };
}

/** What went wrong stands this far under its (fail) line. */
const WHY = "    ";

/** The first few failed tests, each with what went wrong under it, and how many more. */
const failedLines = (fails: { line: string; why?: string }[]): string[] => [
  ...fails.slice(0, 6).flatMap(({ line, why }) => (why ? [line, `${WHY}${why}`] : [line])),
  ...(fails.length > 6 ? [`... ${fails.length - 6} more (fail) lines in the receipt`] : []),
];

/** A failing run's own lines: each (fail) line it has with what went wrong under it (NS-830: on CI the receipt goes away with the runner), else the last few. */
function digest(lines: string[]): string[] {
  const real = lines.map((l) => l.trimEnd()).filter((l) => l.trim() && l.trim() !== "failed");
  const fails = failsWithWhy(real);
  return fails.length ? failedLines(fails) : real.slice(0, 6);
}

/** The failures one verdict (a rule, its outcome and its words) stands for. */
export function failuresOfVerdict(v: { rule: string; outcome: string; explanation: string[] }): Failure[] {
  if (v.outcome === "holds") return [];
  const unknown = v.outcome === "unknown";
  const lines = v.explanation;
  // A fail-fast gate never ran this requirement: not a verdict on it.
  if (lines.length === 1 && /^blocked by /.test(lines[0]!)) return [{ mark: "?", claim: `${v.rule} was not run`, reason: lines[0]! }];
  const rule = v.rule;
  const mark = unknown ? "?" : "✗";
  if (/^pins?(:|$)/.test(rule)) return lines.flatMap((l) => pinFailure(l, mark));
  if (/^ratchets?(:|$)/.test(rule)) return lines.map((l) => ratchetFailure(l, mark));
  if (rule === "boundaries" || /^boundary(:|$)/.test(rule)) return lines.map((l) => {
      const m = l.replace(/^boundary: /, "").replace(/ \(hs boundaries [^)]*\)$/, "").match(/^(\S+): (.*)$/s);
      return { mark, claim: m ? m[2]! : l, id: m ? `boundary ${m[1]}` : "boundary" };
    });
  if (rule === "register" || rule === "lint") {
    return lines.map((l) => {
      const m = l.replace(/^register: /, "").match(/^(.+?): (.*)$/s);
      return m ? { mark, claim: m[2]!, reason: m[1]!, id: "register" } : { mark, claim: l.replace(/^register: /, ""), id: "register" };
    });
  }
  if (/^register: no open /.test(rule)) {
    return lines.map((l) => {
      const m = l.match(/^(\S+) (P\d) (\S+) open: (.*)$/s);
      return m ? { mark, claim: m[4]!, id: m[1]!, reason: `${rule}: an open ${m[2]} ${m[3]}` } : { mark, claim: `${rule}`, reason: first(l) };
    });
  }
  if (/^repo:/.test(rule)) return [{ mark, claim: `${rule} ${unknown ? "could not be judged" : "failed"}`, more: digest(lines) }];
  return lines.length ? lines.map((l) => ({ mark, claim: rule, reason: first(l) })) : [{ mark, claim: rule }];
}

export const failuresOf = (verdicts: { rule: string; outcome: string; explanation: string[] }[]): Failure[] => verdicts.flatMap(failuresOfVerdict);

const noun = (n: number) => `${n} thing${n === 1 ? "" : "s"}`;

/** The verdict first, counting what broke, in words. */
export function verdictWords(subject: string, fs: Failure[]): string {
  const broke = fs.filter((f) => f.mark === "✗").length;
  const unk = fs.length - broke;
  const parts = [...(broke ? [`${noun(broke)} no longer ${broke === 1 ? "holds" : "hold"}`] : []), ...(unk ? [`${noun(unk)} could not be judged`] : [])];
  return `${broke ? "✗" : "?"} ${subject}: ${parts.join(", ")}`;
}

/** Each failure: the claim, the ID aside on the right, the reason under it. */
export function failureLines(fs: Failure[]): string[] {
  const width = Math.min(60, Math.max(0, ...fs.map((f) => f.claim.length)));
  return fs.flatMap((f) => [
    `  ${f.mark} ${f.id ? `${f.claim.padEnd(width)}  (${f.id})` : f.claim}`,
    ...(f.reason ? [`      ${f.reason}`] : []),
    ...(f.more ?? []).map((l) => `      ${l.startsWith(WHY) ? WHY : ""}${l.trim()}`),
  ]);
}

/** How the pins that hold hold (NS-300): a static presence never reads like a passing run. */
export function proofWords(pins: { holds?: boolean; proof?: string; stale?: string; misnamed?: boolean }[]): string {
  const held = pins.filter((p) => p.holds !== false);
  const n = (f: (p: (typeof held)[number]) => boolean) => held.filter(f).length;
  const ran = n((p) => p.proof === "runner");
  const stale = n((p) => p.proof === "reference" && !!p.stale);
  const ref = n((p) => p.proof === "reference" && !p.stale);
  const prov = n((p) => p.proof === "provider");
  const wrong = n((p) => !!p.misnamed);
  return [
    ran ? `${ran} ran and passed` : "",
    ref ? `${ref} by reference (named tests exist, not run here)` : "",
    stale ? `${stale} stale (last ran on other files)` : "",
    prov ? `${prov} vouched by providers${wrong ? `, ${wrong} of them by a test that is not there (hs lint --json names each)` : ""}` : "",
    ref + stale ? "hs pins --run runs them" : "",
  ].filter(Boolean).join(" · ");
}

/** The pins a receipt judged, with their proof: a pins run's results, or the pin observations of a verify or gate. */
export function pinsOfReceipt(outputs: unknown): { holds: boolean; proof?: string; stale?: string; misnamed?: boolean }[] {
  const o = outputs as { pins?: { holds?: boolean; proof?: string; stale?: string; misnamed?: boolean }[]; evidence?: { observations?: Obs[] }; requirements?: { observations?: Obs[] }[] } | undefined;
  type Obs = { id: string; value?: unknown; proof?: string; stale?: string };
  if (o?.pins?.some((p) => p.proof)) return o.pins.map((p) => ({ holds: p.holds !== false, proof: p.proof, stale: p.stale, ...(p.misnamed ? { misnamed: true } : {}) }));
  const seen = new Map<string, Obs>();
  for (const x of [...(o?.evidence?.observations ?? []), ...(o?.requirements ?? []).flatMap((q) => q.observations ?? [])]) if (x.id.startsWith("pin:") && x.proof) seen.set(x.id, x);
  return [...seen.values()].map((x) => ({ holds: x.value === true, proof: x.proof, stale: x.stale }));
}
