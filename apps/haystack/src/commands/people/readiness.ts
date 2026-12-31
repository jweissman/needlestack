// hs readiness (NS-764): readiness.ts gathers, and this puts one view of it into the frame. A state's word lists its
// capabilities, a capability's name opens it, and a word that is neither is refused (NS-763).

import { basename } from "node:path";
import { clause, listed, type Frame } from "../../frame.ts";
import type { Capability, Line, Readiness, State } from "../../readiness.ts";
import type { Call, Command } from "../registry.ts";

type Context = Awaited<ReturnType<Call["context"]>>;

/** The words that are not a capability's name, each with its own view. */
const WORDS = ["defects", "features", "debt", "capabilities", "ready", "untested", "partial", "failing", "urgent", "unstarted", "quiet", "retired", "unplaced", "newcomers", "measures"];
/** What a part was called before, and where it is read now (NS-862). */
const WAS: Record<string, string> = {
  cold: "hs readiness newcomers",
};
/** How many of a list are shown before --all. */
const MOST = 20;

const short = (s: string) => clause(s);
const itemLine = (i: Line) => `${i.id} ${[i.pri, i.state === "open" ? "" : i.state, i.kind].filter(Boolean).join(" ")} · ${short(i.what)}`;

/** A list as lines, cut with a count and the way to see all of it. */
const cut = <T,>(all: T[], line: (x: T) => string, again: string, whole: boolean): string[] => listed(all, line, `${again} --all`, { whole, most: MOST });

const ids = (all: string[], n = 4) => `${all.slice(0, n).join(" ")}${all.length > n ? ` +${all.length - n}` : ""}`;

/** What put a capability where it is, in a few parts. */
async function why(c: Capability): Promise<string[]> {
  const { heldBy, plural } = await import("../../readiness.ts");
  const lesser = c.lesser_defects ? `${plural(c.lesser_defects, "lesser defect")} open` : "";
  const delivered = `${c.delivered} of ${c.asked} asked for delivered`;
  const open = c.open_ids.length ? `open: ${ids(c.open_ids)}` : "";
  const by: Record<State, string[]> = {
    failing: [c.failing ? `${c.failing === 1 ? "pin does" : "pins do"} not hold: ${ids(c.failing_ids)}` : "", c.urgent ? `open P0/P1: ${ids(c.urgent_ids)}` : "", delivered],
    urgent: [c.urgent ? `open P0/P1: ${ids(c.urgent_ids)}` : "", delivered],
    partial: [delivered, open],
    unstarted: [delivered, open],
    untested: [delivered, c.pins ? `not known whether ${c.unknown === 1 ? "a pin holds" : `${c.unknown} pins hold`}` : "no pin"],
    ready: [delivered, `${plural(c.pins, "pin")}: ${heldBy([c]).join(", ")}`],
    quiet: [c.pins ? plural(c.pins, "pin") : ""],
    retired: [c.asked ? `${delivered} before it went` : ""],
  };
  return [...by[c.state], lesser].filter(Boolean);
}

async function listOf(r: Readiness, state: State, about: string, whole: boolean): Promise<Frame> {
  const { MEANING, PIN_IS, plural } = await import("../../readiness.ts");
  const all = r.capabilities.filter((c) => c.state === state);
  const shown = whole ? all : all.slice(0, MOST);
  return {
    name: `READINESS ${state}`,
    about: `${about} · ${plural(all.length, "capability", "capabilities")}`,
    lede: [`${MEANING[state]}${/pin/.test(MEANING[state]) ? ` (${PIN_IS})` : ""}${all.length > 1 && !["quiet", "ready", "retired"].includes(state) ? "; the worst first" : ""}`],
    aspects: await Promise.all(shown.map(async (c) => ({ name: c.id, value: [c.title, ...(await why(c))] }))),
    after: [
      ...(shown.length < all.length ? [`… ${all.length - shown.length} more: hs readiness ${state} --all`] : []),
      ...(all.length ? [`hs readiness ${all[0]!.id} opens one`] : ["none"]),
    ],
  };
}

interface Pin { id: string; claim: string; holds: number | null; held_by: string | null; fault: string | null; proofs: string }
const HELD: Record<string, string> = { run: "ran here", name: "names a test that is there; not run here", provider: "its provider says it holds" };
const pinLine = (p: Pin) => `${p.holds === 1 ? "✓" : p.holds === 0 ? "✗" : "?"} ${p.id} · ${short(p.claim)} · ${p.holds === 1 ? HELD[p.held_by!] : p.holds === 0 ? (p.fault ?? "does not hold") : "not known whether it holds"}`;

/** The one thing that would move it to the next state. */
function nextMove(c: Capability, open: Line[]): string {
  const first = (all: string[]) => all[0]!;
  if (c.state === "failing" || c.state === "urgent") return c.state === "urgent" ? `fix ${first(c.urgent_ids)}: hs context ${first(c.urgent_ids)}` : `make pin ${first(c.failing_ids)} hold; why it does not: hs pins`;
  if (c.state === "retired") return "nothing: it is retired";
  if (c.state === "quiet") return `say what it should do: hs register add --kind requirement --capability ${c.id} --what "…" --apply`;
  if (c.state === "unstarted" || c.state === "partial") return `deliver ${first(c.open_ids)}: hs context ${first(c.open_ids)}`;
  if (c.state === "untested") return c.pins ? "have its pins judged: hs verify" : `pin one claim of it under ${c.id} in the feature map; how: hs help ideas`;
  if (c.ran + c.vouched < c.pins) return "run its pins, so that they hold by more than a name: hs pins --run";
  return open.length ? `nothing for readiness; open here: ${open[0]!.id}` : "nothing: it is ready";
}

async function capability(ctx: Context, r: Readiness, c: Capability, about: string, whole: boolean): Promise<{ frame: Frame; open: Line[]; held: Line[]; pins: Pin[]; next: string }> {
  const { askedAll, report } = await import("../../asking.ts");
  const { observed } = await import("../../observation.ts");
  const { MEANING, PIN_IS, heldBy, plural } = await import("../../readiness.ts");
  const read = observed(ctx);
  const [items, pins] = (await askedAll(read, [report(read, "readiness-items", { id: c.id }), report(read, "readiness-pins", { id: c.id })]))!.map((a) => a.rows) as unknown as [Line[], Pin[]];
  const open = items.filter((i) => i.state !== "held");
  const [set, held] = [items.filter((i) => i.state === "held"), items.length - open.length];
  const next = nextMove(c, open);
  return {
    open,
    held: set,
    pins,
    next,
    frame: {
      name: `READINESS ${c.id}`,
      about: `${about} · ${c.title}`,
      lede: c.section ? [`in ${c.section}`] : [],
      aspects: [
        { name: "state", value: `${c.state}: ${MEANING[c.state]}`, lines: [(await why(c)).join(" · ")] },
        { name: "open", value: open.length || held ? [plural(open.length, "item"), ...(held ? [`${held} held, not counted`] : [])] : "nothing", lines: cut(open, itemLine, `readiness ${c.id} open`, whole) },
        { name: "pins", value: c.pins ? [plural(c.pins, "pin"), ...heldBy([c])] : "none", lines: [PIN_IS, ...cut(pins, pinLine, `readiness ${c.id} pins`, whole)] },
        { name: "next", value: next },
      ],
      after: r.notes,
    },
  };
}

async function debtView(r: Readiness, about: string, whole: boolean): Promise<Frame> {
  const { debtSays, plural } = await import("../../readiness.ts");
  const d = r.debt;
  return {
    name: "READINESS debt",
    about,
    lede: [debtSays(d).join(" · ")],
    aspects: [
      { name: "items", value: `${d.open.length} open, of ${d.recorded} filed as debt`, lines: d.recorded ? cut(d.open, itemLine, "readiness debt items", whole) : ['file one: hs register add --kind debt --what "what slows the work down" --apply'] },
      { name: "held", value: d.files.length ? `${plural(d.numbers, "number")} in ${plural(d.files.length, "file")} (**/*{baseline,ratchet,census}*.json, **/{ratchets,baselines}/*.json)` : "no checked-in file holds numbers", lines: cut(d.files, (f) => `${f.path} · ${plural(f.numbers, "number")} · ${f.gated ? "a ratchet checks it" : "no ratchet checks it"}`, "readiness debt held", whole) },
      { name: "slipped", value: d.slipped.length ? `${plural(d.slipped.length, "ratchet")} worse than what it holds (a ratchet: a number that may only get better)` : "no ratchet is worse than what it holds (a ratchet: a number that may only get better)", lines: d.slipped },
    ],
  };
}

/** One snapshot per report (NS-609), and git status read while the register is, so that a big repository answers in a second. */
async function run(call: Call): Promise<number | undefined> {
  const { indexJob, memoScope, prefetch, snapshotScope, statusJob } = await import("../../gitmemo.ts");
  return snapshotScope(() =>
    memoScope(async () => {
      const ctx = await call.context();
      const { readRegister } = await import("../../register.ts");
      await Promise.all([prefetch(ctx.root, { ...statusJob, ...indexJob }), readRegister(ctx.root, ctx.config.register)]);
      return report(call, ctx);
    }),
  );
}

async function report(call: Call, ctx: Context): Promise<number | undefined> {
  const { o, json } = call;
  const R = await import("../../readiness.ts");
  const { draw, only } = await import("../../frame.ts");
  const { colourOn } = await import("../../style.ts");
  const { gitText } = await import("../../git.ts");
  const { branchFromFiles } = await import("../../gitmemo.ts");
  const [word, part] = o.words.slice(1);
  const whole = o.flags.has("all");
  const r = await R.readiness(ctx);
  const { unreadProviders } = await import("../../register-unread.ts");
  // No share of nothing: a register that could not be read is not one that is not there (NS-797). The measures shown need none (NS-798).
  if (word !== "measures" && !r.items && unreadProviders().length) return console.error(`hs: the register was not read, so there is no readiness to give: ${unreadProviders()[0]}\n  hs verify runs the provider`), 2;
  const branch = branchFromFiles(ctx.root) ?? gitText(ctx.root, "branch", "--show-current");
  const revision = ctx.revision.replace(/^(\w{9})\w+/, "$1");
  const about = `${basename(ctx.root)} · ${branch || "detached"} @ ${revision}`;

  const found = word !== undefined && !WORDS.includes(word) ? r.capabilities.find((c) => c.id === word) : undefined;
  if (word !== undefined && !WORDS.includes(word) && !found) return refuse([word], [...WORDS, ...r.capabilities.map((c) => c.id)], "", WAS[word] ?? R.WAS_STATE[word]);

  // The trend is kept for each reading of the whole report.
  const { readings, recordReading, series } = await import("../../measure.ts");
  const score = R.scoreOf(r);
  const named = r.signal.toward ? `toward ${r.signal.toward.name}` : "readiness"; // each milestone has a trend of its own
  if (word === undefined && score !== undefined) recordReading(ctx.root, { kind: "measure", name: named, at: new Date().toISOString(), revision: ctx.revision, value: score, cached: false });
  if (o.flags.has("short")) {
    if (word !== undefined || json) return refuse([word ?? "--json"], [], "--short ");
    return console.log(R.brief(r)), 0;
  }
  const mission = word === undefined && json ? await (await import("../../news.ts")).missionHead(ctx) : null;

  let frame: Frame;
  let data: object;
  const state = (R.STATES as readonly string[]).includes(word ?? "") ? (word as State) : undefined;
  if (word === undefined) {
    const trend = series(readings(ctx.root, { kind: "measure", name: named }), 16).map((x) => x.value);
    frame = R.overview(r, about, { project: basename(ctx.root), now: new Date(), trend });
    data = { ...r, trend };
  } else if (found) {
    const view = await capability(ctx, r, found, about, whole || part !== undefined);
    frame = view.frame;
    data = { capability: found, open: view.open, held: view.held, pins: view.pins, next: view.next };
  } else if (state) {
    frame = await listOf(r, state, about, whole);
    data = { state, capabilities: r.capabilities.filter((c) => c.state === state) };
  } else if (word === "capabilities") {
    frame = R.states(r, about);
    data = { counts: r.counts, capabilities: r.capabilities };
  } else if (word === "defects" || word === "features") {
    const { askedAll, report: ask } = await import("../../asking.ts");
    const read = (await import("../../observation.ts")).observed(ctx);
    const items = (await askedAll(read, [ask(read, "readiness-open", { facet: word })]))![0]!.rows as unknown as Line[];
    const none = `none open${word === "features" ? `, ${r.features.delivered} delivered` : ""}`;
    frame = { name: `READINESS ${word}`, about, lede: [items.length ? `${items.length} open, the most pressing first` : none], aspects: [], after: cut(items, itemLine, `readiness ${word}`, whole) };
    data = { facet: word, items };
  } else if (word === "debt") {
    frame = await debtView(r, about, whole || part !== undefined);
    data = { debt: r.debt };
  } else if (word === "unplaced") {
    frame = { name: "READINESS unplaced", about, lede: ["items asked for, and open defects, that name no capability of the feature map, so no state counts them"], aspects: [{ name: "items", value: r.unplaced.length ? R.plural(r.unplaced.length, "item") : "none", lines: cut(r.unplaced, itemLine, "readiness unplaced", whole || part !== undefined) }], after: r.unplaced.length ? ['place one: hs register set ID --capability NAME --apply'] : [] };
    data = { unplaced: r.unplaced };
  } else if (word === "measures") {
    const line = (m: (typeof r.measures)[number]) => [m.description ?? "", m.source ? `from ${m.source}` : ""].filter(Boolean).join(" · ");
    frame = {
      name: "READINESS measures",
      about,
      lede: [r.measures.length ? "the repository's own numbers, as last read: nothing is run to show them, and no share counts them" : "none is shown: show = true on a [measure.NAME] in .haystack shows it here (docs/haystack/measures.md)"],
      aspects: r.measures.map((m) => ({ name: m.name, value: R.measureSays(m), lines: line(m) ? [line(m)] : [] })),
    };
    data = { measures: r.measures };
  } else {
    frame = { name: "READINESS newcomers", about, lede: ["can someone who has never seen the project do a task in it? A journey is one such task (hs help cold)"], aspects: [{ name: "journeys", value: r.newcomers.says, lines: r.newcomers.failing.map((f) => `below the bar: ${f}`) }] };
    data = { newcomers: r.newcomers };
  }

  if (part !== undefined) {
    const parts = state ? [] : frame.aspects.map((a) => a.name);
    if (!parts.includes(part)) return refuse([word!, part], parts, `${word} `);
    frame = only(frame, part);
  }
  if (json) return console.log(JSON.stringify({ schema: 1, ...(mission ? { mission } : {}), ...data }, null, 2)), 0;
  // Only what is shown is painted as a word to type; the frame offers any other word it is told of, so none is.
  const typed = Object.fromEntries(frame.aspects.filter((a) => a.name !== "more").map((a) => [a.name, ""]));
  console.log(draw(frame, { name: word === undefined || state ? "readiness" : `readiness ${word}`, aspects: typed }, { colour: colourOn(), columns: process.stdout.isTTY ? process.stdout.columns : undefined }));
  return 0;
}

async function refuse(said: string[], known: string[], under: string, was?: string): Promise<number> {
  const { nearest } = await import("../../requirements.ts");
  const bad = said.at(-1)!;
  const near = [...new Set([nearest(bad, known), ...known.filter((k) => bad.length > 2 && k.includes(bad))])].filter(Boolean).slice(0, 4);
  const takes = under ? known.join(" · ") : `${WORDS.join(" · ")}, or a capability's name (hs atlas --all lists them)`;
  console.error(`hs: hs readiness ${under}does not take "${bad}"${near.length ? ` (did you mean ${near.join(", ")}?)` : ""}\n  ${takes ? `it takes: ${takes}` : "it takes no more words"}${was ? `\n  ${bad}: ${was}` : ""}\n  hs help readiness is its page`);
  return 2;
}

export const command: Command = {
  name: "readiness",
  aliases: ["health"],
  group: "people",
  family: "status",
  order: 10,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["all", "short"],
  // --ids: each listing's own (a state's word lists capabilities).
  ids: { "": "capabilities.id", ...Object.fromEntries(["capabilities", ...WORDS.slice(4, 12)].map((s) => [s, "capabilities.id"])), defects: "items.id", features: "items.id", unplaced: "unplaced.id", debt: "debt.open.id" },
  summary: "how ready the project is: defects, features and debt open, and how much of the feature map is ready",
  usage: [
    "readiness [--short | --json]          the share of capabilities that are ready, and the defects, features and debt open (--short: one line)",
    "readiness [WORD] [PART] [--all] [--json]   what is behind a word: defects, features, debt, capabilities (each in one state: ready, untested,",
    "                                      partial, failing, urgent, unstarted, quiet, retired), unplaced, newcomers, measures; a capability's name opens it (--all: the whole list)",
    "                                      the word beside the number: thriving from 85, healthy from 70, fair from 55, strained from 40, else ailing",
  ],
  acts: ["run what .haystack declares"],
  examples: ["readiness", "readiness --short", "readiness defects"],
  see: ["atlas", "stats", "next"],
  aspects: Object.fromEntries(WORDS.map((w) => [w, ""])),
  asks: ["item", "capability", "pin", "ratchet", "held", "journey"],
  run,
};
