// An item of the register, as every reader of it has it: its fields, what kind of work it is, and a selector over it.

import { parseSelector, selector } from "../../../packages/lang/src/select.ts";

/** Whether nobody has this item: no owner written, or a dash. The one rule for every report that counts such work (NS-757). */
export const ownerless = (i: Pick<Item, "owner">): boolean => /^(—|-)?$/.test(i.owner?.trim() ?? "");

/**
 * The one answer to "was it delivered?" (NS-426): a closed item whose source does not say it was dropped. A bare closed
 * row counts as delivered work; duplicate, wontfix and superseded rows are closed and not delivered.
 */
export const isDelivered = (i: Pick<Item, "state" | "disposition">) => i.state === "closed" && (!i.disposition || i.disposition === "delivered");

/** Closed, and the source says it was not delivered (a duplicate, a wontfix, superseded). */
export const closedNotDelivered = (i: Pick<Item, "state" | "disposition">) => i.state === "closed" && !isDelivered(i);

/** Bronze: one authored row, exactly as written, with its source location. */
export interface RegisterRow {
  source: string;
  line: number;
  section: string;
  cells: Record<string, string>;
  /** How the row is written (NS-218); a table row when absent. */
  shape?: "table" | "checklist" | "heading" | "frontmatter";
  /** A checklist line's tags, in order, each with the line's words should it say the kind (NS-1105). */
  tagged?: { tag: string; what: string }[];
  /** Where to point a reader when `source:line` is not a place (a provider's item has an index): its own file and line. */
  at?: string;
  /** For heading and front-matter shapes: the line each field is written on, by its own name. */
  fields?: Record<string, number>;
  /** For heading and front-matter shapes: the line after which a new field goes. */
  end?: number;
}

/**
 * The populations every view counts, named the same way everywhere (NS-148). "Work items" are items that are not
 * initiatives; "defects and friction" are work items of those two kinds. A view that counts anything else says rows.
 */
export const isWork = (i: Pick<Item, "kind">) => i.kind !== "initiative";

export const DEFECT_KINDS = ["defect", "friction"];

export const isDefect = (i: Pick<Item, "kind">) => DEFECT_KINDS.includes(i.kind);

/** "3 open defects and friction", "1 open defect or friction", "no open defects or friction". */
export const defectsLabel = (n: number, open = "open ") => (n ? `${n} ${open}${n === 1 ? "defect or friction" : "defects and friction"}` : `no ${open}defects or friction`);

/** Silver: a normalized item. */
export interface Item {
  id: string;
  what: string;
  kind: string;
  /** One of the states (open, active, held, closed), read from the repository's word. */
  state: string;
  /** The repository's own word for the state, when it is not the state's name ("fixed", "wontfix"). */
  said?: string;
  /**
   * Why a closed item is closed, where the source says (NS-426): delivered, duplicate, wontfix or superseded, from a
   * disposition column, the repository's word ("wontfix"), or a reason that opens the state cell ("closed: duplicate of
   * NS-12"). A bare closed row has none: closed, and nothing invented about delivery.
   */
  disposition?: string;
  /** The date the state cell carries ("open (2026-11-02)"), when it carries one. */
  since?: string;
  pri: string;
  capability?: string;
  /** The initiative (a register item of kind "initiative") this belongs to. */
  initiative?: string;
  /** Ids that must be closed first. */
  needs: string[];
  /** "agent" when a coding agent may take it unattended; "human" when it needs a decision. */
  owner?: string;
  /** Optional: S0-S3 or critical/major/minor/trivial. Defaults to priority. */
  severity?: string;
  /** Optional: high/medium/low or a number. Defaults to what the item blocks and touches. */
  impact?: string;
  /** Hashtags written in the item (`#parser #syntax`), in the order written: its place in a projected atlas. */
  tags?: string[];
  /** `FILE › TEST` that proves it, from a proof, test or spec column. */
  proof?: string;
  section: string;
  source: string;
  line: number;
}

/**
 * An item's fields in one order, whatever order its table's columns came in, so every implementation prints an item
 * byte for byte the same (hsr's Item declares the same order; scripts/parity.ts --porcelain compares the bytes).
 */
export const ITEM_ORDER = ["id", "what", "kind", "state", "pri", "section", "source", "capability", "initiative", "owner", "severity", "impact", "proof", "said", "disposition", "since", "needs", "tags", "line"] as const;

export function inOrder(item: Item): Item {
  const out: Record<string, unknown> = {};
  for (const k of ITEM_ORDER) if (item[k] !== undefined) out[k] = item[k];
  return out as unknown as Item;
}

/** The fields an item can have, as a selector reads them: the register's columns, and the ones worked out. */
export const ITEM_FIELDS = [...ITEM_ORDER, "facet", "tag", "issue", "stream", "epic"] as const;

const KNOWN = [...ITEM_FIELDS];

/**
 * A selector over items: an unknown field is an error. A stream's own `where` may not use `stream` or `epic`, nor an
 * epic's: both are worked out from selectors, so one inside a selector would recurse.
 */
export function itemSelector(src: string, o: { inStream?: boolean; inEpic?: boolean } = {}): (get: (field: string) => string | string[] | undefined) => boolean {
  const inside = o.inStream ? "stream" : o.inEpic ? "epic" : undefined;
  const known = inside ? KNOWN.filter((f) => f !== "stream" && f !== "epic") : KNOWN;
  try {
    return selector(src, known);
  } catch (e) {
    const bad = inside && /no field "(stream|epic)"/.exec((e as Error).message)?.[1];
    if (bad) throw new Error(`selector: a ${inside}'s where cannot use "${bad}" (streams and epics are what selectors pick, not what they read): "${src}"`);
    // Asked of the register alone, which has no other tables: the same words, where they are answered (NS-972).
    if (!inside && steps(src)) throw new Error(`selector: only the tables of facts take a step to another: hs facts item --where '${src}'`);
    throw e;
  }
}

/** Whether these words are a selector that steps to another table. */
function steps(src: string): boolean {
  const has = (n: ReturnType<typeof parseSelector>): boolean => n.op === "step" || ("left" in n ? has(n.left) || has(n.right) : "of" in n && has(n.of));
  try {
    return has(parseSelector(src, true));
  } catch {
    return false;
  }
}

/** Hashtags in text, in order: `#parser`, `#error-messages`; never `#14` (an issue number) or a URL fragment. */
export function hashtags(text: string): string[] {
  return [...text.matchAll(/(?:^|[\s(])#([A-Za-z][\w-]*)/g)].map((m) => m[1]!.toLowerCase());
}

/** The GitHub issues an item came from (NS-457): each `issue #14` its words name. */
export const issuesIn = (what: string): string[] => [...new Set([...what.matchAll(/\bissue #(\d+)/gi)].map((m) => m[1]!))];

export interface Selection {
  state?: string;
  kind?: string;
  pri?: string;
  capability?: string;
}

export function select(items: Item[], s: Selection): Item[] {
  return items.filter(
    (i) =>
      (!s.state || i.state === s.state) &&
      (!s.kind || i.kind === s.kind) &&
      (!s.pri || i.pri.toLowerCase() === s.pri.toLowerCase()) &&
      (!s.capability || i.capability === s.capability),
  );
}

export function itemLine(i: Item): string {
  return [i.id.padEnd(8), i.pri.padEnd(3), i.kind.padEnd(11), (i.said ?? i.state).padEnd(7), (i.capability ?? "").padEnd(14), i.what]
    .join(" ")
    .trimEnd();
}
