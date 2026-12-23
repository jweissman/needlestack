// Project health: one meter from three facets of the one register.
//
//   defects   what is wrong: open defects and friction, weighted by priority (P0 hurts most)
//   features  what was promised: how much of it is delivered, and how much of that is proven by pins
//   debt      what slows the work down: open debt items, ratchets that slipped, initiatives missed two sprints
//             running (each weighs as a slipped ratchet, 10), notes nobody triaged
//
// Every item is in one register; its facet comes from its kind (defect, friction → defects; feature,
// requirement → features; debt → debt) or, for registers that tag rather than kind, a hashtag (#bug, #feature,
// #debt). A repository may say otherwise in .haystack: [health] defects = [...], features = [...], debt = [...].
//
// The meter is read-only and cheap (no tests are run): `hs health`, a line in `hs stats`.

import { closedNotDelivered, isDelivered, type Item } from "./register.ts";
import { FACETS, commitsAnything, committed, facetOf, type Commitments, type Facet, type HealthConfig } from "./facets.ts";
import { sparkline } from "./measure.ts";

// Facets are read below the meter (sprints, plans), so they live in core (facets.ts, NS-308).
export { FACETS, facetOf, type Facet, type HealthConfig };

/** The meter's parts: the register's three facets, and cold tests (would a newcomer get anywhere?). */
export type Part = Facet | "cold";
export const PARTS: Part[] = [...FACETS, "cold"];
/** Each part's weight; parts with nothing to judge do not count, and the rest share their weight. */
export const WEIGHTS: Record<Part, number> = { defects: 0.32, features: 0.28, debt: 0.2, cold: 0.2 };


const WEIGHT: Record<string, number> = { P0: 40, P1: 15, P2: 5, P3: 2 };
const weightOf = (pri: string) => WEIGHT[pri?.toUpperCase()] ?? 4;
/** A load turned into 0–100: no load is 100; `half` of it halves the score. */
const ease = (load: number, half: number) => Math.round(100 / (1 + load / half));

export interface FacetHealth {
  score: number;
  /** False when there is nothing to judge it by (no register, nothing promised): it does not count. */
  known: boolean;
  /** One line on why, in words. */
  says: string;
  open: number;
  /** The open items that weigh most, ids first. */
  top: string[];
  /** How to have it judged, when there is nothing to judge it by (NS-744). */
  next?: string;
}

export interface Health {
  score: number;
  word: "thriving" | "healthy" | "fair" | "strained" | "ailing" | "unknown";
  facets: Record<Part, FacetHealth>;
  /** Which parts the score is made of, and which had nothing to judge them by (NS-303): a number without this says less than it seems to. */
  coverage: { judged: Part[]; unknown: Part[] };
  /** Where pins and ratchets were read: verify's kept evidence at this clean HEAD, or the sources (NS-296). */
  read?: string;
}

export interface HealthSignals {
  /** Pins in the atlas, how many of them hold, and how many of those because their tests ran here and passed (left out: all of them). */
  pins?: { total: number; holding: number; ran?: number };
  /** Ratchets by status: regressed ones are debt. */
  ratchets?: { status?: string }[];
  /** Initiatives (initiatives.ts) missed in each of the last two closed sprints: each counts as a slipped ratchet does (10 of debt load). */
  missedInitiatives?: string[];
  /** Raw notes waiting for triage. */
  untriaged?: number;
  /** Cold tests (cold.ts): 0–100 from each regime's current median, or unknown. */
  cold?: { score: number; known: boolean; says: string; top: string[] };
  /** What is taken on (NS-302): only committed work and what was delivered count as promised. */
  commitments?: Commitments;
}

const wordOf = (n: number): Health["word"] => (n >= 85 ? "thriving" : n >= 70 ? "healthy" : n >= 55 ? "fair" : n >= 40 ? "strained" : "ailing");
const heaviest = (items: Item[]) => [...items].sort((a, b) => weightOf(b.pri) - weightOf(a.pri) || a.id.localeCompare(b.id, undefined, { numeric: true })).slice(0, 3).map((i) => i.id);

export function health(items: Item[], signals: HealthSignals = {}, config: HealthConfig = {}): Health {
  const live = items.filter((i) => i.kind !== "initiative");
  const of = (f: Facet) => live.filter((i) => facetOf(i, config) === f);
  const open = (xs: Item[]) => xs.filter((i) => i.state !== "closed" && i.state !== "held");

  // Defects: priority-weighted load of what is open. One P1 is 15; ten P2s are 50.
  const defects = open(of("defects"));
  const dLoad = defects.reduce((n, i) => n + weightOf(i.pri), 0);
  const p01 = defects.filter((i) => /^P[01]$/i.test(i.pri)).length;
  const d: FacetHealth = {
    score: ease(dLoad, 40),
    known: live.length > 0,
    says: defects.length ? `${defects.length} open${p01 ? ` (${p01} P0/P1)` : ""}` : "nothing open",
    open: defects.length,
    top: heaviest(defects),
  };

  // Features: delivered of what is promised, and proven by pins where there are any. Promised is what was delivered
  // and what is committed (NS-302); candidates are not promises. A register that commits to nothing is read as before:
  // every item not held is promised.
  const c = signals.commitments;
  const roles = !!c && commitsAnything(live, c);
  const promised = of("features").filter((i) => i.state !== "held" && !closedNotDelivered(i) && (!roles || isDelivered(i) || committed(i, c!)));
  const candidates = roles ? of("features").filter((i) => i.state !== "closed" && i.state !== "held" && !committed(i, c!)).length : 0;
  const delivered = promised.filter(isDelivered).length;
  const share = promised.length ? delivered / promised.length : 1;
  // A pin that only names a test there is has shown nothing (NS-750): what ran here, or is seen to be broken, is judged.
  const pins = signals.pins?.total ? signals.pins : undefined;
  const ran = pins?.ran ?? pins?.holding ?? 0;
  const judged = pins ? ran + (pins.total - pins.holding) : 0;
  const proven = judged ? ran / judged : undefined;
  const fOpen = open(promised);
  const f: FacetHealth = {
    score: Math.floor(100 * (proven === undefined ? share : 0.6 * share + 0.4 * proven)),
    known: promised.length > 0,
    says: promised.length
      ? `${delivered} of ${promised.length} ${roles ? "promised " : ""}delivered${candidates ? ` · ${candidates} candidate${candidates === 1 ? "" : "s"} not counted` : ""}${pins ? ` · ${pins.holding}/${pins.total} pins hold${ran < pins.holding ? ` (${ran || "none"} ran here, ${pins.holding - ran} by name only)` : ""}` : ""}`
      : "nothing promised yet",
    open: fOpen.length,
    top: heaviest(fOpen),
    ...(promised.length ? {} : { next: 'hs register add --kind feature --what "what it should do" --apply' }),
  };

  // Debt: open debt items, ratchets that slipped, and a pile of untriaged notes.
  const debt = open(of("debt"));
  const slipped = (signals.ratchets ?? []).filter((r) => r.status === "regressed").length;
  // A ratchet that could not be measured is unknown, not slipped: said, never scored (NS-296).
  const unmeasured = (signals.ratchets ?? []).filter((r) => r.status === "unknown" || r.status === "error").length;
  const pile = Math.max(0, (signals.untriaged ?? 0) - 10);
  const missed = signals.missedInitiatives ?? [];
  const tLoad = debt.reduce((n, i) => n + weightOf(i.pri), 0) + slipped * 10 + missed.length * 10 + pile;
  // No item was ever debt, and nothing else counts against it: nobody has looked, which is not a clean bill (NS-744).
  const recorded = of("debt").length;
  const tracked = recorded > 0 || tLoad > 0;
  const holding = (signals.ratchets ?? []).filter((r) => r.status && !["regressed", "unknown", "error"].includes(r.status)).length;
  const t: FacetHealth = {
    score: tracked ? ease(tLoad, 30) : 0,
    known: tracked,
    ...(tracked ? {} : { next: `hs register add ${(config.debt ?? ["debt"])[0] === "debt" ? "--kind debt" : `--kind ${config.debt![0]}`} --what "what slows the work down" --apply` }),
    says: [debt.length ? `${debt.length} open` : recorded ? `none open, of ${recorded} recorded` : tracked ? "no debt items" : `not tracked: no item was ever recorded as debt${holding ? ` (${holding} ratchet${holding === 1 ? "" : "s"} held)` : ""}`, slipped ? `${slipped} ratchet${slipped === 1 ? "" : "s"} slipped` : "", unmeasured ? `${unmeasured} unmeasured` : "", missed.length ? `${missed.length} initiative${missed.length === 1 ? "" : "s"} missed two sprints running (${missed.join(", ")})` : "", pile ? `${signals.untriaged} notes untriaged` : ""].filter(Boolean).join(" · "),
    open: debt.length,
    top: heaviest(debt),
  };

  const k: FacetHealth = signals.cold
    ? { score: signals.cold.score, known: signals.cold.known, says: signals.cold.says, open: 0, top: signals.cold.top, ...(signals.cold.known ? {} : { next: "hs help cold" }) }
    : { score: 0, known: false, says: "not tested", open: 0, top: [], next: "hs help cold" };
  // What cannot be judged does not count: weights are shared among the parts that can.
  const all: Record<Part, FacetHealth> = { defects: d, features: f, debt: t, cold: k };
  const parts = PARTS.filter((p) => all[p].known);
  const total = parts.reduce((n, p) => n + WEIGHTS[p], 0);
  const score = total ? Math.round(parts.reduce((n, p) => n + all[p].score * WEIGHTS[p], 0) / total) : 0;
  // A repository with no register is unknown, whatever its cold tests say.
  const word = live.length ? wordOf(score) : "unknown";
  return { score, word, facets: all, coverage: { judged: parts, unknown: PARTS.filter((p) => !all[p].known) } };
}

/** A meter: ten cells, filled to the score. */
export function meter(score: number, width = 10, known = true): string {
  if (!known) return "·".repeat(width);
  const full = Math.round((score / 100) * width);
  return `${"█".repeat(full)}${"░".repeat(width - full)}`;
}

/** What a part is called where a person reads it; --json keeps the part's key. */
export const LABEL: Record<Part, string> = { defects: "defects", features: "features", debt: "debt", cold: "newcomers" };

/** What the one number is: this repository's own indicator, from the parts that could be judged. */
export const indicatorOf = (h: Health) => `an indicator from ${h.coverage.judged.length} of ${PARTS.length} parts${h.coverage.unknown.length ? ` (nothing to judge ${h.coverage.unknown.map((p) => LABEL[p]).join(" or ")} by)` : ""}, for this repository over time and not against another`;

export function renderHealth(h: Health, name?: string): string {
  if (h.word === "unknown") return `HEALTH${name ? `  ${name}` : ""}  ${meter(0, 10, false)}   ?  no register to read yet (hs init finds or starts one)`;
  // NS-303: the parts first, since they say what is so; the number after, with what it covers and what it is not.
  const out = [`HEALTH${name ? `  ${name}` : ""}`];
  for (const f of PARTS) {
    const x = h.facets[f];
    out.push(`  ${LABEL[f].padEnd(9)} ${meter(x.score, 10, x.known)} ${x.known ? String(x.score).padStart(3) : "  ?"}  ${x.says}${x.top.length ? `  · ${x.top.join(" ")}` : ""}`);
  }
  out.push(`  ${"overall".padEnd(9)} ${meter(h.score)} ${String(h.score).padStart(3)}  ${h.word}: ${indicatorOf(h)}`);
  if (h.read) out.push(`  read from ${h.read}`);
  out.push("", "  what each part counts, and its share of the number");
  for (const f of PARTS) out.push(`  ${LABEL[f].padEnd(9)} ${`${Math.round(WEIGHTS[f] * 100)}%`.padStart(4)}  ${FACET_LOOK[f].counts}`);
  const unjudged = PARTS.filter((f) => h.facets[f].next);
  if (unjudged.length) out.push("", "  to have the rest judged (a part marked ? is left out of the number)", ...unjudged.map((f) => `  ${LABEL[f].padEnd(9)} ${h.facets[f].next}`));
  return out.join("\n");
}

/** A repository's health, gathered cheaply from what is on disk: the register, the atlas's pins, ratchets, notes. */
export async function projectHealth(root: string, config: import("../../../packages/protocol/src/index.ts").HaystackConfig): Promise<Health & { items: Item[] }> {
  const { readRegister } = await import("./register.ts");
  const { checkAtlasPins } = await import("./pins.ts");
  const { readNotes } = await import("./notes.ts");
  const { readings, series } = await import("./measure.ts");
  const { existsSync, readFileSync } = await import("node:fs");
  const { items } = await readRegister(root, config.register);
  const { currentSprint } = await import("./sprint.ts");
  const { commitmentsOf } = await import("./facets.ts");
  const commitments = commitmentsOf(items, currentSprint(root, config)?.streams.flatMap((s) => s.ids));
  // NS-437: a standing delta missed in each of the last two closed sprints counts against debt.
  const { missedTwice } = await import("./initiatives.ts");
  const { readSprints } = await import("./sprint.ts");
  const missedInitiatives = Object.keys(config.initiative ?? {}).length ? missedTwice(config, readSprints(root, config), readings(root)) : [];
  const untriaged = await readNotes(root, config.register ?? {})
    .then((ns) => ns.filter((n) => !n.triaged).length)
    .catch(() => 0);
  const { coldFacet } = await import("./cold.ts");
  const cold = coldFacet(root, config);
  // Pins are read as they stand now, so that a run since the last verify counts (NS-750). Provided pins count from their last saved result: health reads, it never runs a provider (NS-270).
  const { asPins, lastProvided } = await import("./providers.ts");
  const facts = await import("./facts.ts");
  const pins = await facts
    .readAtlas(root, config, items)
    .then(async ({ atlas }) => checkAtlasPins(root, atlas, (await import("./execute.ts")).revisionNow(root)))
    .then((rs) => [...rs, ...asPins(lastProvided(root, config))])
    .then((rs) => ({ total: rs.length, holding: rs.filter((r) => r.holds).length, ran: rs.filter((r) => r.holds && r.proof !== "reference").length }))
    .catch(() => undefined);
  // Verify's own evidence, when it was taken at this clean HEAD: the ratchets' verdicts, never read twice (NS-296).
  const kept = facts.keptEvidence(root, "verify");
  const { revisionOf } = await import("./execute.ts");
  const head = kept && !kept.revision.endsWith("+dirty") ? await revisionOf(root) : undefined;
  if (kept && head === kept.revision) {
    const ratchets = kept.observations
      .filter((o) => o.id.startsWith("ratchet:"))
      .map((o) => ({ status: o.execution === "error" ? "unknown" : (o.value as { status?: string } | undefined)?.status }));
    const h = health(items, { pins, ratchets, untriaged, cold, commitments, missedInitiatives }, (config as { health?: HealthConfig }).health);
    return { ...h, read: `verify's evidence at ${kept.revision}`, items };
  }
  // A ratchet has slipped when its latest reading is past its baseline the wrong way.
  const ratchets = Object.entries(config.ratchet ?? {}).map(([name, r]) => {
    const last = series(readings(root, { kind: "ratchet", name })).at(-1)?.value;
    let base: number | undefined;
    try {
      if (r.baseline && existsSync(`${root}/${r.baseline}`)) base = (JSON.parse(readFileSync(`${root}/${r.baseline}`, "utf8")) as { value?: number }).value;
    } catch {}
    const up = (r.compare ?? "nonincreasing") === "nondecreasing";
    return { status: last === undefined || base === undefined ? undefined : (up ? last < base : last > base) ? "regressed" : "held" };
  });
  return { ...health(items, { pins, ratchets, untriaged, cold, commitments, missedInitiatives }, (config as { health?: HealthConfig }).health), items };
}

// ---- The meter in colour: the health manager's face ----

type RGB = [number, number, number];
const fg = (c: RGB, s: string) => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m${s}\x1b[39m`;
const plainWidth = (s: string) => [...s.replace(/\x1b\[[0-9;]*m/g, "")].reduce((n, ch) => n + (/\p{Extended_Pictographic}/u.test(ch) ? 2 : 1), 0);
const bold = (s: string) => `\x1b[1m${s}\x1b[22m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[22m`;
/** Red at 0, amber at 50, green at 100. */
export function scoreColor(score: number): RGB {
  const t = Math.max(0, Math.min(1, score / 100));
  const stops: RGB[] = [[235, 70, 70], [245, 180, 60], [90, 210, 120]];
  const x = t * 2;
  const k = Math.min(1, Math.floor(x));
  const f = x - k;
  return stops[k]!.map((v, n) => Math.round(v + (stops[k + 1]![n]! - v) * f)) as RGB;
}
const FACET_LOOK: Record<Part, { icon: string; label: string; color: RGB; counts: string }> = {
  defects: { icon: "🐞", label: "Defects", color: [255, 128, 118], counts: "open defects and friction, weighted by priority" },
  features: { icon: "✨", label: "Features", color: [138, 176, 255], counts: "promised items (committed or delivered) delivered, and pins that hold" },
  debt: { icon: "🧱", label: "Debt", color: [206, 160, 255], counts: "what slows the work down: open debt items, slipped ratchets, more than ten untriaged notes" },
  cold: { icon: "🧊", label: "Newcomers", color: [128, 220, 240], counts: "cold tests: can someone who has never seen the project do a task in it? (hs help cold)" },
};

/** Digits three rows tall, for the score. */
const BIG: Record<string, [string, string, string]> = {
  "0": ["█▀█", "█ █", "▀▀▀"], "1": ["▀█ ", " █ ", "▀▀▀"], "2": ["▀▀█", "█▀▀", "▀▀▀"], "3": ["▀▀█", " ▀█", "▀▀▀"], "4": ["█ █", "▀▀█", "  ▀"],
  "5": ["█▀▀", "▀▀█", "▀▀▀"], "6": ["█▀▀", "█▀█", "▀▀▀"], "7": ["▀▀█", "  █", "  ▀"], "8": ["█▀█", "█▀█", "▀▀▀"], "9": ["█▀█", "▀▀█", "▀▀▀"], "?": ["▀▀█", " ▀ ", " ▀ "],
};
export function bigNumber(n: string): [string, string, string] {
  const rows: [string, string, string] = ["", "", ""];
  for (const ch of n) for (let r = 0; r < 3; r++) rows[r] += `${(BIG[ch] ?? BIG["?"]!)[r]} `;
  return rows;
}

/** A bar that fills in the score's colour, shaded dark to bright; half cells for precision. */
function bar(score: number, width: number, known = true): string {
  if (!known) return dim("·".repeat(width));
  const cells = (score / 100) * width;
  const full = Math.floor(cells);
  const half = cells - full >= 0.5;
  const c = scoreColor(score);
  const lit = [...Array(full)].map((_, k) => fg(c.map((v) => Math.round(v * (0.5 + (0.5 * k) / width))) as RGB, "█")).join("");
  return lit + (half ? fg(c, "▌") : "") + dim("─".repeat(Math.max(0, width - full - (half ? 1 : 0))));
}

export const spark = (values: number[]): string => (values.length < 2 ? "" : sparkline(values));

/** The meter for a terminal: the score large and in its colour, every part labelled with what it counts. */
export function renderHealthColor(h: Health, name?: string, o: { trend?: number[]; explain?: boolean; width?: number; now?: Date } = {}): string {
  const W = Math.max(60, Math.min(o.width ?? 78, 96));
  const when = (o.now ?? new Date()).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).toLowerCase();
  const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - plainWidth(s)));
  if (h.word === "unknown") return `\n  ${bold(name ?? "")}  ${dim("no register to read yet · hs init finds or starts one")}\n`;
  const c = scoreColor(h.score);
  const digits = bigNumber(String(h.score));
  const right = [`${bold(fg(c, h.word.toUpperCase()))}`, dim(`${name ?? ""} · ${when}`), o.trend && o.trend.length > 1 ? `${fg(c, spark(o.trend))} ${dim(`last ${o.trend.length}`)}` : dim("trend: one reading so far")];
  const out = [""];
  for (const p of PARTS) {
    const x = h.facets[p];
    const look = FACET_LOOK[p];
    const n = x.known ? fg(scoreColor(x.score), bold(String(x.score).padStart(3))) : dim("  ·");
    out.push(`   ${look.icon} ${pad(bold(fg(look.color, look.label)), 11)} ${bar(x.score, 24, x.known)} ${n}  ${x.known ? x.says : dim(x.says)}`);
    if (x.next) out.push(`      ${dim(`to have it judged: ${x.next}`)}`);
    if (x.top.length) out.push(`      ${dim(`${p === "cold" ? "below the bar" : "weighs most"}: ${x.top.join(" ")}`)}`);
  }
  out.push("", ...digits.map((r, k) => `   ${bold(fg(c, r))}   ${right[k]}`), "", `   ${bar(h.score, W - 6)}`, `   ${dim(indicatorOf(h))}`);
  if (o.explain) {
    out.push("", `   ${bold("How it is made")}`);
    for (const p of PARTS) out.push(`   ${pad(FACET_LOOK[p].label, 11)} ${dim(`${Math.round(WEIGHTS[p] * 100)}%`)}  ${dim(FACET_LOOK[p].counts)}`);
    out.push(`   ${dim("A part with nothing to judge does not count; the others share its weight. Formula v2 (2026-12-03).")}`);
  } else out.push("", `   ${dim("hs health --explain · how each part is made")}`);
  return `${out.join("\n")}\n`;
}
