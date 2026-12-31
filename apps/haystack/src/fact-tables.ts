// The tables of facts, by name: what happened (warehouse.ts keeps it) and what is so now (current.ts fills it). Apart from
// both, so that naming a table loads no SQLite.

/** The tables that hold facts, in the order hs facts lists them. */
export const FACT_TABLES = ["receipt", "reading", "invocation", "queue_event", "landing", "landing_change", "landing_flake", "item_event", "item_commit", "trunk_commit", "file_change", "number_event", "pin_event", "ci_run", "ci_job", "ci_poll", "test_file", "test_case"] as const;

export const CURRENT = {
  /** components, epics, tags and needs hold several words; facet, stream and epics are worked out as `hs register --where` does. */
  /** disposition: why it was closed, where the register says (empty: delivered). */
  item: "id, pri, state, kind, capability, components, stream, facet, epics, tags, needs, initiative, owner, section, source, line, what, disposition, names",
  capability: "id, title, section, status",
  /**
   * asks: what the claim is about, by its words: limit, agreement, budget, condition or presence. holds: 1 or 0, each proof's own, as hs pins
   * judges it without running it (the claim holds where the least of its rows does), empty when a provider has said nothing of it; held_by: run (its tests ran here and
   * passed), name (a test of that name is there) or provider (its provider says so); fault: why it does not hold (NS-764).
   */
  pin: "capability, spec, test, provider, claim, id, asks, holds, held_by, fault",
  /** Which specs prove an item. how: id (the pin is the item's own) or named (the pin's claim, spec or test names it). */
  proves: "item, pin, spec, test, how",
  /** baseline: the file its held value is kept in. */
  ratchet: "name, status, value, held, compare, baseline, detail",
  /** The last reading of each, taken when at says and at that revision, and the one before it; no value where it was never read here (NS-973). */
  measure: "name, value, unit, at, revision, previous, description",
  /**
   * Each boundary as hs boundaries judges it. crossed: imports over a line that the baseline has not; circling: allowed ones now part of a cycle; stray: files in no
   * module; knot: files that import each other, and knot_held, the most there may be; fault: the first thing wrong (NS-973).
   */
  boundary: "name, holds, crossed, circling, stray, knot, knot_held, baseline, fault",
  /** record: whole, partial (hs cannot see all it reads) or none. */
  spec: "file, state, why, record, ended, ms, at",
  /** how: file, or list, when path is a GLOB pattern of names the spec looked through. */
  reads: "spec, how, path",
  /** Since the trunk, committed or not. how: git's letter (A added, M modified, D deleted). */
  changed: "path, how",
  /** Each committed text file. kind: code, test, doc or data; component: its module in [boundary.components], else in the first boundary with edges. */
  file: "path, kind, component, lines",
  /** Each import the repository's boundaries read, and the modules at its ends. */
  import: "from_path, to_path, from_module, to_module, boundary",
  /** Each file a code file leads to, wherever it is. how: import, types (its types alone) or names (its path is in quotes) (NS-825). */
  leads: "from_path, to_path, how",
  /** What each spec file takes, in ms, as the file [assess] timings names says; lane: where [assess.lanes] sends it, empty for here. */
  spec_time: "file, ms, lane",
  note: "at, author, triaged, line, text",
  lane: "id, item, item_state, branch, ahead, behind, done, created, kind, path",
  decision: "name, date, title, supersedes, path",
  /** What hs lint says now. level: error or warning; place: the file and line, or the table of .haystack. */
  finding: "level, rule, place, message",
  /** Each open question a person must rule on, as hs decide lists them. kind: item, design, open or notes; holds: the open items it blocks. */
  question: "id, kind, question, place, age_days, holds",
  /** Design documents and decision records. proposed: 1 while its status line says so; items: the register items it names. */
  doc: "path, title, date, proposed, items, text",
  /** The ranges of ids lanes hold, and how many of each are used. */
  lease: "lane, prefix, first, last, used, live, at",
  /** goal: what it is for, as its file says; closed: the day it was, and empty while it runs. */
  sprint: "id, goal, started, ends, closed, path",
  /** Each item a sprint planned; closed is the day the sprint was, and empty while it runs. */
  sprint_item: "sprint, item, stream, started, ends, closed",
  /** Each kept number (a ratchet's baseline, or a file [facts] numbers names) that differs from the trunk's. */
  moved: "file, name, was, value",
  /** The words each thing can be found by (terms.ts). kind: item (what it says), pin (its claim), document (its title) or file (its name and folder). things: how many of its kind have the word; kind_things: how many have any (NS-775: a word's rarity). norm: how much all the thing's words weigh together, the root of their squared rarities' sum. */
  term: "kind, id, term, things, kind_things, norm",
  /** What hs keeps in <git-dir>/haystack (hs state). class: what kind it is, or other where no store declares the file. on_disk: the schema written there; newer: 1 if a newer hs wrote it. */
  store: "path, class, present, bytes, version, on_disk, newer, what",
  /** Each number the repository checks in (JSON baseline, ratchet and census files). gated: 1 if a ratchet or boundary checks its file (NS-764). */
  held: "path, name, value, gated",
  /**
   * Each cold journey declared and where it stands. counted: 0 if only a model judges it; runs: of the last three, how many
   * are kept; passes: 1 or 0; score: the median of the current ones, 0 to 1; tried: the day of the newest run (NS-764).
   */
  journey: "name, counted, runs, passes, score, tried",
};
export type Name = keyof typeof CURRENT;
/** Columns that hold several words. */
export const SETS: Record<string, string[]> = { item: ["components", "epics", "tags", "needs"], question: ["holds"], doc: ["items"] };

/**
 * How the rows of two tables belong together (NS-972): what a selector may step along, either way. Declared once, here; steps.test.ts walks each.
 * `by` is the way from the first table to the second, each table with the columns it is joined by; one between them is only passed through.
 * A step is named for the table it leads to, unless `names` says otherwise: there, then back.
 */
export interface Link { by: readonly [table: string, columns: string][]; names?: readonly [there: string, back: string] }
export const LINKS: Link[] = [
  { by: [["item", "id"], ["proves", "item"], ["proves", "pin, spec, test"], ["pin", "id, spec, test"]] },
  { by: [["item", "needs"], ["item", "id"]], names: ["needs", "needed_by"] },
  { by: [["item", "capability"], ["capability", "id"]] },
  { by: [["item", "id"], ["lane", "item"]] },
  { by: [["item", "id"], ["sprint_item", "item"]] },
  { by: [["item", "id"], ["sprint_item", "item"], ["sprint_item", "sprint"], ["sprint", "id"]] },
  { by: [["item", "id"], ["question", "holds"]] },
  { by: [["item", "id"], ["doc", "items"]] },
  { by: [["item", "id"], ["item_event", "item"]] },
  { by: [["item", "id"], ["item_commit", "item"]] },
  { by: [["pin", "capability"], ["capability", "id"]] },
  { by: [["pin", "spec"], ["spec", "file"]] },
  { by: [["spec", "file"], ["reads", "spec"]] },
  { by: [["spec", "file"], ["spec_time", "file"]] },
  { by: [["spec", "file"], ["file", "path"]] },
  { by: [["spec", "file"], ["test_file", "file"]] },
  { by: [["file", "path"], ["reads", "path"]] },
  { by: [["file", "path"], ["changed", "path"]] },
  { by: [["file", "path"], ["leads", "from_path"]] },
  { by: [["file", "path"], ["file_change", "path"]] },
  { by: [["changed", "path"], ["reads", "path"]] },
  { by: [["changed", "path"], ["leads", "to_path"]] },
  { by: [["ratchet", "baseline"], ["held", "path"]] },
  { by: [["ratchet", "baseline"], ["moved", "file"]] },
  { by: [["boundary", "baseline"], ["held", "path"]] },
  { by: [["boundary", "baseline"], ["moved", "file"]] },
  { by: [["boundary", "name"], ["import", "boundary"]] },
  { by: [["decision", "path"], ["doc", "path"]] },
  { by: [["lane", "id"], ["lease", "lane"]] },
  { by: [["trunk_commit", "sha"], ["item_commit", "sha"]] },
  { by: [["trunk_commit", "sha"], ["item_event", "sha"]] },
  { by: [["trunk_commit", "sha"], ["file_change", "sha"]] },
  { by: [["landing", "key"], ["landing_change", "landing"]] },
  { by: [["landing", "key"], ["landing_flake", "landing"]] },
  { by: [["ci_run", "key"], ["ci_job", "run"]] },
  { by: [["ci_run", "key"], ["test_file", "run"]] },
  { by: [["test_file", "id"], ["test_case", "test_file"]] },
];
/** The steps that lead from a table: each by its name, with the way to the table it leads to. */
export function stepsFrom(table: string): Record<string, Link["by"]> {
  const out: Record<string, Link["by"]> = {};
  for (const { by, names } of LINKS) {
    const [first, last] = [by[0]![0], by.at(-1)![0]];
    if (first === table) out[names?.[0] ?? last] = by;
    if (last === table) out[names?.[1] ?? first] = by.toReversed();
  }
  return out;
}

/**
 * What a relation promises whoever joins it (NS-770): one row, the key no two rows share, whose record it is, and how it says that it is incomplete.
 * Those the plans read (plans.ts) are here; relations.test.ts fills each and holds it to its key. A relation in CURRENT is of this checkout; any
 * other is history, the same from every worktree of the clone.
 */
export interface Relation { row: string; key: readonly string[]; from: "ci" | "register" | "commits" | "atlas" | "proofs" | "runs" | "worktree"; gaps: string }
export const RELATIONS: Record<string, Relation> = {
  ci_run: { row: "one attempt of one run of a workflow", key: ["key"], from: "ci", gaps: "reports is kept, or why its results are not here; ci_poll says how far anyone looked" },
  ci_poll: { row: "one look at GitHub for runs", key: ["key"], from: "ci", gaps: "whole is 0 where it did not get all it asked for" },
  test_file: { row: "one spec file in one published report of an attempt", key: ["run", "report", "file", "earlier"], from: "ci", gaps: "ms is empty where no time was given, and timed says whose time it is; an attempt with no row published nothing of that file" },
  item_event: { row: "one change of an item, as one commit made it, or there: it was in the oldest version kept, whenever it was filed", key: ["source", "sha", "item", "change"], from: "register", gaps: "versions a partial clone leaves out are counted under absent:register in source" },
  item_commit: { row: "one item one commit names", key: ["sha", "item"], from: "commits", gaps: "none: git holds them all" },
  trunk_commit: { row: "one commit of the trunk", key: ["sha"], from: "commits", gaps: "none: git holds them all, but for a shallow clone" },
  item: { row: "one register item as it is now", key: ["id"], from: "register", gaps: "a provider with no accepted result is named in the coverage, and its items are not here" },
  pin: { row: "one proof of one claim of one capability", key: ["capability", "id", "spec", "test"], from: "atlas", gaps: "a provider with no accepted result is named in the coverage; holds is empty where a provider has not said" },
  spec: { row: "one spec file that a pin names or a run recorded", key: ["file"], from: "proofs", gaps: "record is whole, partial or none, and the coverage counts pinned specs without a whole one" },
  reads: { row: "one thing one recorded spec read", key: ["spec", "how", "path"], from: "proofs", gaps: "a spec with no whole record can read what is not here: spec.record" },
  leads: { row: "one way one code file leads to another file", key: ["from_path", "to_path", "how"], from: "worktree", gaps: "a language whose imports hs does not read leads nowhere, and the coverage counts its changed files" },
  spec_time: { row: "the time kept of one spec file, or the lane it is given to", key: ["file"], from: "worktree", gaps: "a spec with neither has no row; ms is empty where only a lane is given" },
  proves: { row: "one proof of one claim, for one item it belongs to or names", key: ["item", "pin", "spec", "test", "how"], from: "atlas", gaps: "as for pin; a claim that names no item is in pin alone" },
  test_case: { row: "one test in one spec file of one published report", key: ["test_file", "name"], from: "ci", gaps: "as for test_file; a report that names no tests has none here" },
  receipt: { row: "one run of a check or a task in this clone", key: ["key"], from: "runs", gaps: "a trimmed log keeps the newest and the archive the rest; the tests that failed are in digest since NS-942" },
  reading: { row: "one reading of a measure, a ratchet or a pinned test in this clone", key: ["key"], from: "runs", gaps: "a test that was skipped has none" },
  landing: { row: "one landing tried in this clone", key: ["key"], from: "runs", gaps: "another clone's are not here" },
  landing_flake: { row: "one test that failed in a landing's suite and passed alone", key: ["landing", "task", "file", "test"], from: "runs", gaps: "as for landing" },
  changed: { row: "one file that differs from the trunk, committed or not", key: ["path"], from: "worktree", gaps: "none: git compares them now" },
};
