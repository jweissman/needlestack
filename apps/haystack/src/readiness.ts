// Readiness (NS-764, docs/design/2026-12-23-readiness.md): each capability of the feature map in one state, the debt and
// where it is kept, and whether a newcomer gets anywhere. It replaced hs health's one blended number, which nobody could
// check. The rule for a state is the SQL question `readiness` (readiness-reports.ts): nothing here judges a capability.

import { askedAll, report, type Asked } from "./asking.ts";
import { coldFacet, type Journey } from "./cold.ts";
import type { RunContext } from "./run-context.ts";
import { ICONS, short, type Frame } from "./frame.ts";
import { observed } from "./observation.ts";
import { lastProvided } from "./providers.ts";
import { signalOf, signalRows, verdictOf, type Signal } from "./signal.ts";

/** The states, in the order they are listed. */
export const STATES = ["ready", "untested", "partial", "failing", "urgent", "unstarted", "quiet", "retired"] as const;
export type State = (typeof STATES)[number];
export const MEANING: Record<State, string> = {
  ready: "all that was asked of it is built, and no test it relies on is known to fail",
  untested: "all of it is built, but no test is tied to it, or how it did is not known",
  partial: "some of what was asked of it is still open",
  failing: "a test it relies on is missing or does not pass",
  urgent: "a P0 or P1 defect is open in it",
  unstarted: "asked for, and none of it is built",
  quiet: "nothing is asked of it",
  retired: "gone, and on the map only for its history; not counted",
};
/** What a state was called before v0.5.0, and what it is now (NS-862). */
export const WAS_STATE: Record<string, string> = {
  broken: "it was two things, now told apart: hs readiness urgent, hs readiness failing",
  unproven: "hs readiness untested",
  unbegun: "hs readiness unstarted",
};
/** The states of what items ask something of, the worst first: what the front page lists (NS-862). */
const JUDGED = ["failing", "urgent", "unstarted", "partial", "untested", "ready"] as const;
/** Words the pages use that a reader may not know. */
export const CAPABILITY_IS = "a capability is one thing the product can do, a line of its feature map";
export const PIN_IS = "a pin ties a claim to the test that proves it";

export interface Capability {
  id: string;
  title: string;
  section: string;
  state: State;
  asked: number;
  delivered: number;
  open: number;
  urgent: number;
  lesser_defects: number;
  pins: number;
  failing: number;
  unknown: number;
  ran: number;
  vouched: number;
  urgent_ids: string[];
  failing_ids: string[];
  open_ids: string[];
}
export interface Line { id: string; pri: string; state: string; kind?: string; what: string }
export interface Debt {
  /** Items of the debt facet ever recorded, and those open. */
  recorded: number;
  open: Line[];
  /** Checked-in files of held numbers, those with any. */
  files: { path: string; numbers: number; gated: boolean }[];
  numbers: number;
  gated: number;
  /** Ratchets worse than what they hold. */
  slipped: string[];
  /** false: no item was ever debt and no file holds a number, so nobody has looked. */
  tracked: boolean;
}
/** A measure with `show = true`, as it was last read: nothing is run to show it (NS-795). */
export interface Shown {
  name: string;
  description?: string;
  value?: number;
  unit?: string;
  /** current: read from its source as it is now. stale: the source has changed since, or is older than stale_after. unknown: never read, or not dated. */
  state: "current" | "stale" | "unknown";
  why?: string;
  /** What it is read from, when that was made as it says itself, and when hs read it. */
  source?: string;
  observed_at?: string;
  read_at?: string;
}

export interface Readiness {
  capabilities: Capability[];
  counts: Record<State, number>;
  /** Capabilities that items ask something of, how many of those are ready, and the share in whole percent. */
  asked_for: number;
  ready: number;
  share?: number;
  unplaced: Line[];
  debt: Debt;
  newcomers: { known: boolean; says: string; failing: string[] };
  /** Open defects, and what was asked for: open and delivered, whether or not a capability claims it. */
  defects: { open: number };
  features: { open: number; delivered: number };
  /** The repository's own numbers that it asked to have shown (NS-795). No share counts them. */
  measures: Shown[];
  /** Whether main is red or green, and the milestone in hand (NS-1083). */
  signal: Signal;
  /** Items in the register at all: none, and there is nothing to judge. */
  items: number;
  /** What the rows cannot show, such as a provider's result that is old. */
  notes: string[];
}

const words = (v: unknown) => (typeof v === "string" && v ? v.split(" ") : []);

const utc = (at: string) => `${at.slice(0, 16).replace("T", " ")} UTC`;

/** The measures to show: the last reading of each, held against its source as it is now. */
async function shownMeasures(ctx: RunContext): Promise<Shown[]> {
  const { readings, recordedResult, sourceTime, ttlMs } = await import("./measure.ts");
  const { measureId } = await import("./measures.ts");
  const { since } = await import("./style.ts");
  return Promise.all(Object.entries(ctx.config.measure ?? {}).filter(([, m]) => m.show === true).map(async ([name, m]): Promise<Shown> => {
    const now = m.observed ? sourceTime(ctx.root, m.observed) : undefined;
    const source = now?.file ?? m.inputs?.join(" ");
    const last = readings(ctx.root, { kind: "measure", name }).filter((r) => typeof r.value === "number").at(-1);
    const base = { name, ...(m.description ? { description: m.description } : {}), ...(m.unit ? { unit: m.unit } : {}), ...(source ? { source } : {}) };
    const again = `hs measure ${name}`;
    if (!last) return { ...base, state: "unknown", why: `never read here: ${again} reads it` };
    const at = last.observed;
    const said = { ...base, value: last.value, read_at: last.at, ...(at ? { observed_at: at } : {}) };
    if (now?.why) return { ...said, state: "unknown", why: now.why };
    if (now && at !== now.at) return { ...said, state: "stale", why: `${now.file} is now of ${utc(now.at!)}: ${again} reads it` };
    if (!now && m.inputs?.length && !(await recordedResult(ctx, measureId(name, m), m.command, m))) return { ...said, state: "stale", why: `what it reads has changed: ${again} reads it` };
    const limit = m.stale_after ? ttlMs(m.stale_after) : undefined;
    return limit !== undefined && Date.now() - Date.parse(at ?? last.at) > limit ? { ...said, state: "stale", why: `older than ${m.stale_after} (${since(at ?? last.at)})` } : { ...said, state: "current" };
  }));
}

/** One measure in words: its number, why not to trust it, and when what it reads was made (or, not known, when it was read). */
export const measureSays = (m: Shown): string[] => [
  `${m.value === undefined ? "unknown" : `${m.value}${m.unit === "%" ? "%" : m.unit ? ` ${m.unit}` : ""}`}`,
  m.state === "current" ? "" : [m.value === undefined ? "" : m.state, m.why].filter(Boolean).join(": "),
  m.observed_at ? `of ${utc(m.observed_at)}` : m.read_at ? `read ${utc(m.read_at)}` : "",
].filter(Boolean);

/** Reads only: nothing is run, and a provider gives what it last said. */
export async function readiness(context: RunContext): Promise<Readiness> {
  const ctx = observed(context);
  const answers = await askedAll(ctx, [
    report(ctx, "readiness"),
    report(ctx, "readiness-unplaced"),
    report(ctx, "readiness-debt"),
    { sql: "select name from ratchet where status = 'regressed' order by name" },
    { sql: "select count(*) n from item" },
    // The same tables hs facts gives anyone (NS-764).
    { sql: "select path, count(*) numbers, max(gated) gated from held group by path order by path" },
    { sql: "select * from journey" },
    report(ctx, "readiness-count"),
  ]);
  const [rows, unplaced, debtItems, slipped, count, held, journey, facets] = answers as [Asked, Asked, Asked, Asked, Asked, Asked, Asked, Asked];
  const of = (name: string) => Number(facets.rows[0]?.[name] ?? 0);
  const capabilities = (rows.rows as unknown as (Omit<Capability, "urgent_ids" | "failing_ids" | "open_ids"> & Record<"urgent_ids" | "failing_ids" | "open_ids", string | null>)[]).map(
    (r): Capability => ({ ...r, urgent_ids: words(r.urgent_ids), failing_ids: words(r.failing_ids), open_ids: words(r.open_ids) }),
  );
  const counts = Object.fromEntries(STATES.map((s) => [s, capabilities.filter((c) => c.state === s).length])) as Record<State, number>;
  const askedFor = capabilities.filter((c) => c.asked && c.state !== "retired").length;
  const files = held.rows.map((f) => ({ path: String(f.path), numbers: Number(f.numbers), gated: !!f.gated }));
  const items = debtItems.rows as unknown as (Line & { open: number })[];
  // A provider's own ratchets are as it last gave them: a read starts no provider.
  const worse = [...new Set([...slipped.rows.map((r) => String(r.name)), ...lastProvided(ctx.root, ctx.config).flatMap((p) => (p.ratchets ?? []).filter((x) => (x.direction === "lower" ? x.value > x.held : x.value < x.held)).map((x) => `${p.provider}/${x.name}`))])].sort();
  const debt: Debt = {
    recorded: items.length,
    open: items.filter((i) => i.open).map(({ id, pri, state, what }) => ({ id, pri, state, what })),
    files,
    numbers: files.reduce((n, f) => n + f.numbers, 0),
    gated: files.filter((f) => f.gated).length,
    slipped: worse,
    tracked: items.length > 0 || files.length > 0 || worse.length > 0,
  };
  const cold = coldFacet(ctx.root, ctx.config, new Date(), journey.rows as unknown as Journey[]);
  return {
    capabilities,
    counts,
    asked_for: askedFor,
    ready: counts.ready,
    ...(askedFor ? { share: Math.floor((100 * counts.ready) / askedFor) } : {}),
    unplaced: unplaced.rows as unknown as Line[],
    debt,
    newcomers: { known: cold.known, says: cold.says, failing: cold.top },
    defects: { open: of("defects") },
    features: { open: of("features"), delivered: of("delivered") },
    measures: await shownMeasures(ctx),
    signal: await signalOf(ctx),
    items: Number(count.rows[0]?.n ?? 0),
    notes: rows.notes.filter((n) => !n.startsWith("current state:") && !n.startsWith("a provider's ratchets")),
  };
}

/** The counts without the lists, for a report that only mentions readiness. */
export function summaryOf(r: Readiness) {
  const { capabilities: _, unplaced, debt, notes: __, ...rest } = r;
  return { ...rest, unplaced: unplaced.length, debt: { recorded: debt.recorded, open: debt.open.length, files: debt.files.length, numbers: debt.numbers, gated: debt.gated, slipped: debt.slipped, tracked: debt.tracked } };
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const headline = (r: Readiness) => (r.asked_for ? `${r.ready} of ${plural(r.asked_for, "capability", "capabilities")} ${r.ready === 1 || r.asked_for === 1 ? "is" : "are"} ready` : "no capability has anything asked of it yet");
export const NO_REGISTER = "no register to read yet (hs init finds or starts one)";

/** By what the pins of these capabilities hold: told apart, since a test that is only named has shown nothing (NS-750). */
export function heldBy(of: Capability[]): string[] {
  const sum = (k: "pins" | "ran" | "vouched" | "failing" | "unknown") => of.reduce((n, c) => n + c[k], 0);
  const named = sum("pins") - sum("ran") - sum("vouched") - sum("failing") - sum("unknown");
  return [
    sum("ran") || !sum("vouched") ? `${sum("ran")} ran here` : "",
    sum("vouched") ? `${sum("vouched")} vouched for by their provider` : "",
    named ? `${named} only ${named === 1 ? "names" : "name"} a test that is there` : "",
    sum("failing") ? `${sum("failing")} ${sum("failing") === 1 ? "does" : "do"} not hold` : "",
    sum("unknown") ? `${sum("unknown")} not known` : "",
  ].filter(Boolean);
}

export function debtSays(d: Debt): string[] {
  if (!d.tracked) return ["not tracked: no item was ever filed as debt, and no checked-in file holds numbers"];
  return [
    d.open.length ? `${plural(d.open.length, "item")} open` : d.recorded ? `no item open, of ${d.recorded} filed` : "no item filed as debt",
    d.files.length ? `${plural(d.numbers, "number")} held in ${plural(d.files.length, "baseline file")}, ${d.gated} of them checked by a ratchet` : "no file of held numbers",
    `${plural(d.slipped.length, "ratchet")} slipped`,
  ];
}

/** The share that is ready, or why there is none. */
const shareOf = (r: Readiness) => (r.share === undefined ? "nothing asked for yet" : `${r.share}% ready`);

/** hs readiness --short: the number and three counts, for a prompt or a status line. */
export const brief = (r: Readiness) => (r.items ? short(shareOf(r), `${ICONS.defects} ${r.defects.open}`, `${ICONS.features} ${r.features.open}`, `${ICONS.debt} ${r.debt.recorded || !r.debt.numbers ? r.debt.open.length : `${r.debt.numbers} held`}`) : NO_REGISTER);

const listFew = (all: string[], n = 3) => (all.length ? `${all.slice(0, n).join(" ")}${all.length > n ? " …" : ""}` : "");

/** The share of the milestone in hand that is done; of the capabilities that are ready where no milestone is named. */
export const scoreOf = (r: Readiness): number | undefined => (r.signal.toward ? Math.floor((100 * r.signal.toward.closed) / r.signal.toward.of) : r.share);

/** The report: one number, and what is open. What each part means is on the page its word opens. */
export function overview(r: Readiness, about: string, at?: { project: string; now: Date; trend: number[] }): Frame {
  if (!r.items) return { name: "READINESS", about: NO_REGISTER, aspects: [] };
  const { defects, features, debt, counts } = r;
  const t = r.signal.toward;
  const wide = String(r.asked_for).length;
  const named = (s: State) => r.capabilities.filter((c) => c.state === s).map((c) => c.id);
  // Each state with what it means, on the page that counts it; the names where they are few and want a hand (NS-862).
  const states = JUDGED.filter((s) => counts[s]).map((s) => `${String(counts[s]).padStart(wide)} ${s.padEnd(9)} ${MEANING[s]}${(s === "failing" || s === "urgent") ? `: ${listFew(named(s))}` : ""}`);
  return {
    name: "READINESS",
    about: `${about} · ${headline(r)}`,
    // The big number is of the milestone in hand where one is named: of the whole map it says how much was ever wished for (NS-1083).
    ...(at && scoreOf(r) !== undefined ? { dial: { score: scoreOf(r)!, verdict: verdictOf(r.signal), says: t ? `${t.name}: ${t.closed} of ${t.of} items closed` : `${r.ready} of ${r.asked_for} capabilities ready`, about: `${at.project} · ${at.now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).toLowerCase()}`, trend: at.trend } } : {}),
    aspects: [
      ...signalRows(r.signal),
      { name: "defects", icon: ICONS.defects, value: defects.open ? `${defects.open} open` : "none open" },
      { name: "features", icon: ICONS.features, value: `${features.open || "none"} open, ${features.delivered} delivered` },
      { name: "debt", icon: ICONS.debt, value: debt.tracked ? [debt.open.length ? `${debt.open.length} open` : debt.recorded ? "none open" : "none filed", ...(debt.numbers ? [`${plural(debt.numbers, "number")} kept in files, so that they do not get worse`] : []), ...(debt.slipped.length ? [`${plural(debt.slipped.length, "ratchet")} slipped`] : [])] : "not tracked" },
      ...(r.asked_for ? [{ name: "capabilities", icon: ICONS.capabilities, value: CAPABILITY_IS.replace(/^a capability is /, ""), lines: states }] : []),
      ...(r.measures.length ? [{ name: "measures", icon: ICONS.measures, ...(r.measures.length === 1 ? { value: [`${r.measures[0]!.name} ${measureSays(r.measures[0]!)[0]}`, ...measureSays(r.measures[0]!).slice(1)] } : { value: `${r.measures.length} of the repository's own`, lines: r.measures.map((m) => `${m.name} ${measureSays(m).join(" · ")}`) }) }] : []),
      { name: "more", value: ["hs readiness NAME opens a capability", "or any word above"] },
    ],
    after: r.notes,
  };
}

/** Every state a word, with what it means and a few of its capabilities. */
export function states(r: Readiness, about: string): Frame {
  const wide = String(Math.max(...Object.values(r.counts), r.unplaced.length)).length + 2;
  const say = (n: number, meaning: string, ids = "") => `${String(n).padEnd(wide)}${meaning}${ids ? `: ${ids}` : ""}`;
  const ready = r.capabilities.filter((c) => c.state === "ready");
  return {
    name: "READINESS capabilities",
    about: `${about} · ${headline(r)}`,
    lede: [`${PIN_IS}${ready.length ? `; those of the ready: ${heldBy(ready).join(", ")}` : ""}`],
    aspects: [
      ...STATES.filter((s) => s !== "retired" || r.counts[s]).map((s) => ({ name: s, value: say(r.counts[s], MEANING[s], listFew(r.capabilities.filter((c) => c.state === s).map((c) => c.id))) })),
      ...(r.unplaced.length ? [{ name: "unplaced", value: say(r.unplaced.length, `${r.unplaced.length === 1 ? "item" : "items"} no capability claims, so not judged here`) }] : []),
    ],
    after: ["hs readiness WORD lists one of these · hs readiness NAME opens a capability"],
  };
}
