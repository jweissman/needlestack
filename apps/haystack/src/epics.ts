// Epics (docs/design/2026-12-09-ways-of-working.md section 2): named selectors over the register. Taken together they
// should cover every item, so hs says how complete each is, which items none covers and which several do.
//
//   [epic.landing-queue]
//   about = "landing traffic as a queue hs runs"
//   where = "tag = landing or capability = landing"
//
// The register's initiative rows (kind initiative, I-0…) read as epics too: an item whose `initiative` names one is in
// it. Initiative rows are the frame, not work: they are in no epic and never count as uncovered or toward a total.
// An epic's `where` cannot use `stream` or `epic` (they are worked out from selectors, like the epic itself).
// This module imports only the register, so the sprint layer can read `epic` as a field without a cycle.

import type { Fields } from "../../../packages/lang/src/select.ts";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { facetOf, type HealthConfig } from "./facets.ts";
import { closedNotDelivered, issuesIn, isWork, itemSelector, type Item } from "./register.ts";

/** An item's fields as a selector reads them, apart from the two worked out over the whole register (`stream`, `epic`). */
export function baseFields(i: Item, health?: HealthConfig): Fields {
  return (f) => {
    if (f === "facet") return facetOf(i, health);
    if (f === "tag" || f === "tags") return i.tags ?? [];
    if (f === "issue") return issuesIn(i.what);
    if (f === "needs") return i.needs;
    const v = (i as unknown as Record<string, unknown>)[f];
    return typeof v === "string" ? v : undefined;
  };
}

export interface Epic {
  name: string;
  about?: string;
  /** The selector (absent for a register initiative row that no [epic.*] shares a name with). */
  where?: string;
  /** True when the register has a row of kind initiative with this id. */
  row?: boolean;
}

/** The epics a config declares, in order. */
export function declaredEpics(config: HaystackConfig): Epic[] {
  return Object.entries(config.epic ?? {}).map(([name, e]) => ({ name, about: e.about, where: e.where }));
}

/** Declared epics, then the register's initiative rows not already named (a declared epic may share an initiative's id). */
export function epicsOf(config: HaystackConfig, items: Item[] = []): Epic[] {
  const out = declaredEpics(config);
  for (const i of items)
    if (!isWork(i)) {
      const same = out.find((e) => e.name === i.id);
      if (same) same.row = true;
      else out.push({ name: i.id, about: i.what, row: true });
    }
  return out;
}

/** Which epics an item is in: the ones whose selector picks it, and the initiative it names. Initiative rows are in none. */
export function epicMembership(config: HaystackConfig, fieldsOf: (i: Item) => Fields): (i: Item) => string[] {
  const preds = declaredEpics(config).map((e) => ({ name: e.name, pick: e.where ? itemSelector(e.where, { inEpic: true }) : () => false }));
  return (i) => {
    if (!isWork(i)) return [];
    const f = fieldsOf(i);
    const names = preds.filter((p) => p.pick(f)).map((p) => p.name);
    if (i.initiative && !names.includes(i.initiative)) names.push(i.initiative);
    return names;
  };
}

const STATES = ["open", "active", "held", "closed"] as const;
export type EffState = (typeof STATES)[number];

/** Held, or still open in a held initiative, reads as held; anything not closed, held or active reads as open. */
export function effectiveState(i: Item, byId: Map<string, Item>): EffState {
  if (i.state === "closed") return "closed";
  if (i.state === "held" || (i.initiative && byId.get(i.initiative)?.state === "held")) return "held";
  return i.state === "active" ? "active" : "open";
}

export interface EpicRow {
  name: string;
  about?: string;
  where?: string;
  total: number;
  open: number;
  active: number;
  held: number;
  closed: number;
  /** Of the closed, those that were not delivered: a wontfix, a duplicate, superseded (NS-753). */
  refused: number;
  /** Delivered, of what was not refused: 0–100, rounded; 0 where nothing is left. */
  percent: number;
}

export interface EpicsReport {
  epics: EpicRow[];
  totals: { work: number; open: number; active: number; held: number; closed: number; refused: number; percent: number; covered: number };
  /** Work items in no epic. */
  uncovered: string[];
  /** Work items in two or more epics, with the epics. */
  overlaps: { id: string; epics: string[] }[];
}

/** Pure: items and a membership function in, the coverage report out. Nothing is excluded from a percentage. */
export function epicsReport(items: Item[], epics: Epic[], membership: (i: Item) => string[]): EpicsReport {
  const byId = new Map(items.map((i) => [i.id, i]));
  const work = items.filter(isWork);
  const rows = new Map<string, EpicRow>(epics.map((e) => [e.name, { name: e.name, about: e.about, where: e.where, total: 0, open: 0, active: 0, held: 0, closed: 0, refused: 0, percent: 0 }]));
  const uncovered: string[] = [];
  const overlaps: EpicsReport["overlaps"] = [];
  const totals = { work: work.length, open: 0, active: 0, held: 0, closed: 0, refused: 0, percent: 0, covered: 0 };
  for (const i of work) {
    const s = effectiveState(i, byId);
    const refused = Number(closedNotDelivered(i));
    totals[s]++;
    totals.refused += refused;
    const in_ = membership(i);
    for (const n of in_) {
      const r = rows.get(n) ?? rows.set(n, { name: n, total: 0, open: 0, active: 0, held: 0, closed: 0, refused: 0, percent: 0 }).get(n)!;
      r.total++;
      r[s]++;
      r.refused += refused;
    }
    if (!in_.length) uncovered.push(i.id);
    else totals.covered++;
    if (in_.length > 1) overlaps.push({ id: i.id, epics: in_ });
  }
  const pct = (c: number, t: number) => (t ? Math.round((100 * c) / t) : 0);
  for (const r of rows.values()) r.percent = pct(r.closed - r.refused, r.total - r.refused);
  totals.percent = pct(totals.closed - totals.refused, totals.work - totals.refused);
  return { epics: [...rows.values()], totals, uncovered, overlaps };
}

/** The lint warning's text, for a set of work items in no epic. */
export const uncoveredText = (ids: string[]): string | undefined =>
  ids.length ? `${ids.length} item${ids.length === 1 ? " is" : "s are"} in no epic (${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ", …" : ""}); hs epics uncovered lists them` : undefined;

