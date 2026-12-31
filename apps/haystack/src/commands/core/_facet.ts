// hs defects and hs features (NS-938): one facet of the register as a noun. What belongs to it is what hs readiness and the register's
// `facet` field say (facets.ts), and what is open is what every report counts (NS-816). A file whose name starts with _ is not a command.

import { basename } from "node:path";
import { asReported, openWork } from "../../effective.ts";
import { facetOf, type Facet } from "../../facets.ts";
import type { RunContext } from "../../run-context.ts";
import { readRegister, type Item } from "../../register.ts";
import { stateOf, stateWords } from "../../register-words.ts";
import type { Report } from "../../report.ts";
import { colourOn, paint } from "../../style.ts";
import { one, partialWords, READS_SCHEMA, type Options } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

type Noun = "defects" | "features";
const SINGULAR: Record<Noun, string> = { defects: "defect", features: "feature" };
const FILE_ONE: Record<Noun, string> = { defects: 'hs bug "what you ran, and what it did"', features: 'hs feature "what it should do"' };
const LIST_FLAGS = ["all", "state", "pri", "capability"];

interface Asked {
  ctx: RunContext;
  noun: Noun;
  o: Options;
  json: boolean;
  /** Every item of this facet, its state as a listing reads it. */
  mine: Item[];
  /** The whole register, for what a flag may name. */
  items: Item[];
  faults: string;
  data: { faults: unknown[]; partial?: unknown[] };
}

async function read(call: Call, noun: Noun): Promise<Asked> {
  const ctx = await call.context();
  const facts = await readRegister(ctx.root, ctx.config.register);
  const health = (ctx.config as { health?: Parameters<typeof facetOf>[1] }).health;
  const mine = asReported(facts.items).filter((i) => i.kind !== "initiative" && facetOf(i, health) === (noun as Facet));
  const faults = [facts.faults.length ? `${facts.faults.length} faults in the register (hs verify)` : "", partialWords(facts.partial).replace(/^ · /, "")].filter(Boolean).join(" · ");
  return { ctx, noun, o: call.o, json: call.json, mine, items: facts.items, faults, data: { faults: facts.faults, ...(facts.partial.length ? { partial: facts.partial } : {}) } };
}

/** A value the register does not have is refused by name: "0 items" would read as none to fix (NS-930). */
async function picked({ ctx, o, mine, items }: Asked): Promise<Item[]> {
  const [state, pri, capability] = [one(o, "state"), one(o, "pri"), one(o, "capability")];
  if (state !== undefined && o.flags.has("all")) throw new Error("--all is every state: give it or --state, not both");
  let out = state === undefined ? (o.flags.has("all") ? mine : openWork(mine)) : mine;
  if (state !== undefined) {
    const words = stateWords(ctx.config.register);
    const is = stateOf(state, words);
    if (!is) throw new Error(`--state ${state}: no such state\n  it takes: ${[...new Set([...Object.keys(words), ...Object.values(words).flat()])].join(" · ")}`);
    out = out.filter((i) => (is === state.toLowerCase() ? i.state === is : (i.said ?? i.state).toLowerCase() === state.toLowerCase()));
  }
  if (pri !== undefined) {
    const known = [...new Set(["P0", "P1", "P2", "P3", ...items.map((i) => i.pri).filter(Boolean)])];
    if (!known.some((k) => k.toLowerCase() === pri.toLowerCase())) throw new Error(`--pri ${pri}: no such priority\n  it takes: ${known.sort().join(" · ")}`);
    out = out.filter((i) => i.pri.toLowerCase() === pri.toLowerCase());
  }
  if (capability !== undefined) {
    if (!items.some((i) => i.capability === capability)) await knownCapability(ctx, capability, items);
    out = out.filter((i) => i.capability === capability);
  }
  return out;
}

async function knownCapability(ctx: RunContext, capability: string, items: Item[]): Promise<void> {
  const { unplaced } = await import("./_register.ts");
  // With no feature map, only the items say what a capability is.
  const no = ctx.config.atlas?.source ? await unplaced(ctx, capability, items) : `no item has capability "${capability}"; hs register --by capability lists those in use`;
  if (no) throw new Error(`--capability ${capability}: ${no}`);
}

/** One line: id, priority, state, capability, words. A pipe gets all of it; a terminal cuts at its width. */
function lineOf(i: Item, widths: [number, number], terminal: { columns?: number; colour: boolean }): string {
  const head = [i.id.padEnd(widths[0]), (i.pri || "-").padEnd(3), i.state.padEnd(6), (i.capability || "-").padEnd(widths[1])];
  const words = i.what.replace(/\s+/g, " ").trim();
  const room = terminal.columns ? Math.max(10, terminal.columns - head.join(" ").length - 1) : Infinity;
  const said = words.length > room ? `${words.slice(0, room - 1)}…` : words;
  if (terminal.colour) {
    head[0] = paint("id", head[0]!);
    if (/^P[01]$/i.test(i.pri)) head[1] = paint("fail", head[1]!);
  }
  return `${head.join(" ")} ${said}`;
}

async function list(asked: Asked): Promise<Report | number> {
  const { noun, json, mine, faults } = asked;
  const items = await picked(asked);
  if (faults) console.error(`hs ${noun}: ${faults}`);
  if (json) return { data: { schema: READS_SCHEMA, items, ...asked.data }, page: "" };
  // Nothing on stdout when there is nothing: `| wc -l` is the count.
  if (!items.length) {
    console.error(mine.length ? `no ${SINGULAR[noun]} matches (${mine.length} in the register; --all lists them)` : none(noun));
    return 0;
  }
  const terminal = { columns: process.stdout.isTTY ? process.stdout.columns : undefined, colour: colourOn() };
  const wide = (of: (i: Item) => string) => Math.max(...items.map((i) => of(i).length));
  const widths: [number, number] = [wide((i) => i.id), wide((i) => i.capability || "-")];
  return { page: items.map((i) => lineOf(i, widths, terminal)).join("\n") };
}

const none = (noun: Noun) => `no ${SINGULAR[noun]} in the register yet: ${FILE_ONE[noun]} files the first`;

/** Filed and closed in the last seven days; null where git has no history of the register to tell it by. */
async function week({ ctx, mine }: Asked): Promise<{ filed: number; closed: number; atLeast: boolean } | null> {
  const { askedAll, report } = await import("../../asking.ts");
  const ids = JSON.stringify(mine.map((i) => i.id));
  const got = await askedAll(ctx, [
    report(ctx, "weekly-flow", { weeks: 1, ids }),
    { sql: "select item, to_state from item_event where change in ('created', 'there', 'state') order by datetime(at), rowid" },
  ]);
  const row = got?.[0]?.rows[0];
  if (!row || row.known === "none") return null;
  // What is not yet committed has no day in git: it was done since the last commit.
  // An item that was there when the kept history begins has no state in it: when that one was closed is not known, and it is not counted (NS-1003).
  const last = new Map(got![1]!.rows.map((r) => [r.item as string, r.to_state as string | null]));
  const unfiled = mine.filter((i) => !last.has(i.id)).length;
  const unclosed = mine.filter((i) => i.state === "closed" && last.get(i.id) !== "closed" && last.get(i.id) !== null).length;
  return { filed: Number(row.opened) - Number(row.reopened) + unfiled, closed: Number(row.closed) + unclosed, atLeast: row.known === "part" };
}

/** Why the week cannot be told: a provider's register has a past only once it was asked for one; that of files is git's. */
async function untold(ctx: RunContext): Promise<string> {
  const { registerProviders } = await import("../../item-history.ts");
  const [name] = registerProviders(ctx.config.register);
  return name ? `not known: what provider ${name} gave at past commits is not kept here; hs facts refresh register reads it` : "not known: git has no history of the register yet";
}

async function count(asked: Asked, bare: boolean): Promise<Report> {
  const { ctx, noun, mine, faults } = asked;
  const open = openWork(mine);
  const held = mine.filter((i) => i.state === "held").length;
  const closed = mine.filter((i) => i.state === "closed").length;
  const byPri = [...new Set(open.map((i) => i.pri || "none"))].sort().map((p) => [p, open.filter((i) => (i.pri || "none") === p).length] as const);
  const lately = await week(asked);
  const data = { schema: READS_SCHEMA, total: mine.length, open: open.length, held, closed, by_pri: Object.fromEntries(byPri), week: lately && { filed: lately.filed, closed: lately.closed, at_least: lately.atLeast }, ...asked.data };
  // "At least 0" says nothing.
  const least = (n: number) => `${lately?.atLeast && n ? "at least " : ""}${n}`;
  const aspects = [
    { name: "open", value: `${open.length}${byPri.length ? ` (${byPri.map(([p, n]) => (p === "none" ? `${n} with no priority` : `${p} ${n}`)).join(", ")})` : ""}${held ? `; ${held} more held` : ""}` },
    { name: "closed", value: String(closed) },
    { name: "7 days", value: lately ? `${least(lately.filed)} filed, ${least(lately.closed)} closed` : await untold(ctx) },
  ];
  const how = { name: "more", value: [...(mine.length ? [`hs ${noun} list, the open ones, one a line`, "list --all", "--state S", "--pri P", "--capability C"] : []), `hs help ${noun}, what a ${SINGULAR[noun]} is`] };
  const about = `${basename(ctx.root)} · ${mine.length ? `${mine.length} in the register` : none(noun)}`;
  return { data, page: { name: noun.toUpperCase(), about, aspects: [...(mine.length ? aspects : []), ...(bare ? [how] : [])], ...(!bare && faults ? { after: [faults] } : {}) } };
}

async function run(call: Call, noun: Noun): Promise<Report | number> {
  const action = call.action;
  const asked = await read(call, noun);
  const listing = LIST_FLAGS.filter((f) => call.o.flags.has(f) || call.o.values.has(f));
  if (action === "count" && listing.length) throw new Error(`--${listing[0]} is a flag of hs ${noun} list, not of count`);
  if (action === "list" || listing.length) return list(asked);
  return count(asked, action !== "count");
}

/** The command for one facet: the two differ in their words alone. */
export function facetCommand(noun: Noun, order: number): Command {
  const single = SINGULAR[noun];
  return {
    name: noun,
    group: "core",
    family: "register",
    order,
    mode: "show",
    aspects: {},
    summary: `the ${noun} of the register: how many, and one a line`,
    booleans: ["all"],
    ids: { list: "items.id" },
    usage: [
      `${noun} [--json]                        how many are open and closed, by priority, and lately; then how to list them`,
      `${noun} list [--all] [--state S] [--pri P] [--capability C] [--ids] [--json]   the open ones, one a line: id, priority, state, capability, words`,
      `${noun} count [--json]                  the summary alone`,
    ],
    reads: ["items"],
    asks: ["item_event", "item_commit", "item"],
    examples: [noun, `${noun} list --pri P1`, `${noun} count`],
    see: ["register", single === "defect" ? "bug" : "feature", single === "defect" ? "features" : "defects"],
    run: (call) => run(call, noun),
  };
}
