// The tables of facts, by name: what happened (warehouse.ts keeps it) and what is so now (current.ts fills it). Apart from
// both, so that naming a table loads no SQLite.

/** The tables that hold facts, in the order hs facts lists them. */
export const FACT_TABLES = ["receipt", "reading", "invocation", "queue_event", "landing", "landing_change", "landing_flake", "item_event", "item_commit", "number_event", "ci_run", "ci_job", "test_file", "test_case"] as const;

export const CURRENT = {
  /** epics, tags and needs hold several words; facet and stream are worked out as `hs register --where` works them out. */
  item: "id, pri, state, kind, capability, stream, facet, epics, tags, needs, initiative, owner, section, source, line, what",
  capability: "id, title, section, status",
  pin: "capability, spec, test, provider, claim, id",
  /** Which specs prove an item. how: id (the pin is the item's own) or named (the pin's claim, spec or test names it). */
  proves: "item, pin, spec, test, how",
  ratchet: "name, status, value, held, compare, detail",
  /** record: whole, partial (hs cannot see all it reads) or none. */
  spec: "file, state, why, record, ended, ms, at",
  /** how: file, or list, when path is a GLOB pattern of names the spec looked through. */
  reads: "spec, how, path",
  /** Since the trunk, committed or not. how: git's letter (A added, M modified, D deleted). */
  changed: "path, how",
};
export type Name = keyof typeof CURRENT;
/** Columns that hold several words. */
export const SETS: Record<string, string[]> = { item: ["epics", "tags", "needs"] };
