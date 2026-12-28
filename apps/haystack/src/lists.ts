// NS-766: the front page of each list report (docs/design/2026-12-23-a-report-is-brief.md): the answer, the first few,
// how many more and what prints them all. What a command printed before is behind --all; a part's full list is behind its
// word. Each builds a Frame from what its own module worked out: nothing here judges or counts anew.

import { openWork, stateIn } from "./effective.ts";
import { basename } from "node:path";
import type { AtlasView } from "./atlas.ts";
import type { DecisionRecord } from "./decisions.ts";
import type { EpicRow, EpicsReport } from "./epics.ts";
import { clause, FEW, listed, share, type Aspect, type Frame } from "./frame.ts";
import type { Judgement } from "./initiatives.ts";
import type { Column } from "./kanban.ts";
import type { Punch } from "./punchlist.ts";
import { defectsLabel, isWork } from "./register-item.ts";
import type { Item } from "./register.ts";
import type { Tidy } from "./tidy.ts";
import type { Burnable, Near } from "./warden.ts";

/** A title as one line: without its Markdown, and short enough to stay on an 80-column screen beside its id. */
const title = (text: string, width = 62) => clause(text.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim(), width);
const itemLine = (i: { id: string; pri?: string; what: string }, width?: number) => `${i.id}${i.pri ? ` ${i.pri}` : ""} · ${title(i.what, width)}`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A name in one line: a few of the ids, and that there are more. */
const few = (ids: string[], n = 5) => `${ids.slice(0, n).join(" ")}${ids.length > n ? " …" : ""}`;
/** A heading as a word that can be typed. */
export const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** The rows of a list that has an aspect each: those shown, and the line `listed` says of the rest. */
function rows<T>(all: T[], again: string, most = FEW): [T[], string[]] {
  const lines = listed(all, () => "", again, { most });
  const shown = lines.length && lines.at(-1) !== "" ? lines.length - 1 : lines.length;
  return [all.slice(0, shown), lines.slice(shown)];
}

/** How to go further, as the frame's own last line says it. */
const way = (...parts: string[]): Aspect => ({ name: "more", value: parts });

const frame = (name: string, root: string, headline: string, on: Partial<Frame> = {}): Frame => ({ name, about: `${basename(root)} · ${headline}`, aspects: [], ...on });

// --- atlas ------------------------------------------------------------------

type Node = AtlasView["nodes"][number];
/** The words of hs atlas that are not the name of a part of the map. */
export const ATLAS_WORDS = ["unfiled", "unpinned", "unmapped"];

/** Items of every kind that are done, defects too, as hs register epics counts them; "delivered" is what hs readiness says of what was asked for (NS-851). */
const done = (r: Node["rollup"]) => r.closed - r.refused;
const says = (r: Node["rollup"]) => (r.items - r.refused ? `${share(done(r), r.items - r.refused, "done")} · ${r.open ? `${r.open} open` : "none open"}${r.held ? `, ${r.held} held` : ""}` : "nothing filed");
const flat = (nodes: Node[]): Node[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
const leaves = (nodes: Node[]) => flat(nodes).flatMap((n) => n.capabilities);
const pinned = (c: Node["capabilities"][number]) => !!(c.pins?.length || c.provided?.length);
/** Most open first: a reader comes for where the work is. Those level keep the order of the map. */
const byOpen = <T extends { rollup: Node["rollup"] }>(all: T[]) => [...all].sort((a, b) => b.rollup.open - a.rollup.open);

/** The word each heading is typed by: its key, else its title; with its label where that word is taken. */
export function atlasNames(v: AtlasView): Map<Node, string> {
  const nodes = flat(v.nodes);
  const taken = new Set([...ATLAS_WORDS, ...leaves(v.nodes).map((c) => c.id)]);
  // What a heading adds in brackets is an aside, not its name.
  const wanted = nodes.map((n) => n.key ?? slug(n.title.replace(/\([^)]*\)/g, "")));
  return new Map(nodes.map((n, k) => [n, wanted[k] && !taken.has(wanted[k]!) && wanted.indexOf(wanted[k]!) === wanted.lastIndexOf(wanted[k]!) ? wanted[k]! : slug(`${wanted[k]} ${n.path}`)]));
}

export function atlasFrame(v: AtlasView, root: string): Frame {
  const t = v.totals;
  if (!t.capabilities && !t.items) return { name: "ATLAS", about: 'nothing on the map yet: name a capability in the register, or [atlas] source = "…" in .haystack', aspects: [] };
  const names = atlasNames(v);
  // The sections, where they fit a screen; else the aspects they are in.
  const sections = v.nodes.flatMap((n) => (n.children.length ? n.children : [n]));
  const [shown, more] = rows(byOpen(sections.length <= FEW + 1 ? sections : v.nodes), "atlas --all");
  const bare = leaves(v.nodes).filter((c) => !pinned(c)).length;
  return frame("ATLAS", root, `${t.closed - t.refused} items done, ${t.open} open${t.held ? `, ${t.held} held` : ""}`, {
    lede: v.stale ? [`⚠ ${title(v.stale, 100)}`] : [],
    aspects: [
      ...shown.map((n) => ({ name: names.get(n)!, theirs: true, value: says(n.rollup) })),
      ...(t.unfiled ? [{ name: "unfiled", value: `${t.unfiled} of ${count(t.capabilities, "capability", "capabilities")} have no item filed` }] : []),
      ...(bare ? [{ name: "unpinned", value: `${bare} of ${t.capabilities} have no pin (a test that proves a claim)` }] : []),
      ...(v.unmapped.length ? [{ name: "unmapped", value: `${count(v.unmapped.length, "item")} not on the map` }] : []),
      way("hs atlas NAME opens a part", "--all prints the whole map"),
    ],
    after: more,
  });
}

/** One of unfiled, unpinned and unmapped, as a list. */
export function atlasWord(v: AtlasView, root: string, word: string, whole: boolean): Frame {
  if (word === "unmapped") return frame("ATLAS unmapped", root, `${count(v.unmapped.length, "item")} not on the map`, { after: listed(v.unmapped, (i) => itemLine(i), "atlas unmapped --all", { whole, most: 12 }) });
  const all = leaves(v.nodes).filter((c) => (word === "unfiled" ? !c.rollup.items : !pinned(c)));
  return frame(`ATLAS ${word}`, root, `${count(all.length, "capability", "capabilities")} ${word === "unfiled" ? "with no item filed" : "with no pin"}`, {
    after: [...listed(all, (c) => `${c.id}  ${title(c.title)}`, `atlas ${word} --all`, { whole, most: 12 }), ...(all.length ? [`hs readiness ${all[0]!.id} opens one`] : [])],
  });
}

/** The heading or capability a word names, if any. */
export function atlasFind(v: AtlasView, word: string): { node: Node } | { cap: Node["capabilities"][number] } | undefined {
  const names = atlasNames(v);
  const lower = word.toLowerCase();
  const node = flat(v.nodes).find((n) => [names.get(n)!, n.path, n.key ?? "", slug(n.title)].some((x) => x.toLowerCase() === lower));
  const cap = leaves(v.nodes).find((c) => c.id === word);
  return cap ? { cap } : node ? { node } : undefined;
}

export function atlasPart(v: AtlasView, root: string, found: NonNullable<ReturnType<typeof atlasFind>>): Frame {
  if ("cap" in found) {
    const c = found.cap;
    return frame(`ATLAS ${c.id}`, root, `${title(c.title, 50)}: ${says(c.rollup)}`, { after: [`hs readiness ${c.id} opens it: its state, open items and pins`] });
  }
  const n = found.node;
  const names = atlasNames(v);
  const word = names.get(n)!;
  const under = [...n.children.map((c) => ({ name: names.get(c)!, rollup: c.rollup })), ...n.capabilities.map((c) => ({ name: c.id, rollup: c.rollup }))];
  const [shown, more] = rows(byOpen(under), `atlas ${word} --all`, 10);
  return frame(`ATLAS ${word}`, root, `${n.title}: ${says(n.rollup)}`, {
    aspects: shown.map((c) => ({ name: c.name, value: says(c.rollup) })),
    after: [...more, ...(n.direct.length ? [`${count(n.direct.length, "item")} filed on the heading itself`] : []), `hs atlas ${word} --all prints all of it`],
  });
}

/** Every word hs atlas takes, for the refusal of one it does not. */
export const atlasWords = (v: AtlasView) => [...ATLAS_WORDS, ...atlasNames(v).values(), ...leaves(v.nodes).map((c) => c.id)];

// --- punchlist --------------------------------------------------------------

export type Held = { item: Item; why: string }[];
const heldSays = (h: Held[number]) => `${h.item.id} (${h.why.replace(/^held: /, "")})`;

function areas(list: Punch[]): [string, number][] {
  const where = new Map<string, number>();
  for (const p of list) if (p.where) where.set(p.where, (where.get(p.where) ?? 0) + 1);
  return [...where].sort((a, b) => b[1] - a[1]);
}

export function punchlistFrame(root: string, list: Punch[], held: Held): Frame {
  const byPri = new Map<string, number>();
  for (const p of list) byPri.set(p.item.pri || "no priority", (byPri.get(p.item.pri || "no priority") ?? 0) + 1);
  const hot = areas(list).filter(([, n]) => n > 1);
  return frame("PUNCHLIST", root, list.length ? `${defectsLabel(list.length)}, worst first` : defectsLabel(0), {
    lede: list.length ? [[...byPri].sort().map(([k, n]) => `${k} ${n}`).join(" · "), ...listed(list, (p) => itemLine(p.item, 54), "punchlist --all")] : [],
    aspects: [
      ...(held.length ? [{ name: "held", value: `${held.length} not ranked: ${heldSays(held[0]!)}${held.length > 1 ? " …" : ""}` }] : []),
      ...(hot.length ? [{ name: "areas", value: hot.slice(0, 2).map(([w, n]) => `${w} ${n}`) }] : []),
      ...(list.length ? [way("hs punchlist --why: how the order is made")] : []),
    ],
  });
}

export function punchlistWord(root: string, word: string, list: Punch[], held: Held, whole: boolean): Frame {
  if (word === "held") return frame("PUNCHLIST held", root, `${count(held.length, "item")} held, so not ranked`, { after: listed(held, (h) => `${heldSays(h)} · ${title(h.item.what, 50)}`, "punchlist held --all", { whole, most: 12 }) });
  const all = areas(list);
  return frame("PUNCHLIST areas", root, `where the ${list.length} are`, { after: listed(all, ([w, n]) => `${String(n).padStart(4)}  ${w}`, "punchlist areas --all", { whole, most: 12 }) });
}

// --- decisions --------------------------------------------------------------

const ruling = (d: DecisionRecord) => `${d.date}  ${title(d.title, 64)}`;

export function decisionsFrame(root: string, all: DecisionRecord[], matched?: string): Frame {
  if (!all.length) return { name: "DECISIONS", about: matched === undefined ? "none recorded yet: they live in docs/decisions/ (hs decide records one)" : "no decision record matches", aspects: [] };
  const replaced = all.filter((d) => d.supersedes).length;
  const again = `decisions${matched === undefined ? "" : ` --grep ${matched}`} --all`;
  return frame("DECISIONS", root, `${count(all.length, "record")}, newest first`, {
    lede: listed(all, ruling, again),
    aspects: [
      ...(replaced && matched === undefined ? [{ name: "supersedes", value: `${replaced} of them replace an earlier one` }] : []),
      way("hs decisions NAME|DATE opens one", "--ids lists the names"),
    ],
  });
}

export function supersedingFrame(root: string, all: DecisionRecord[], whole: boolean): Frame {
  const hits = all.filter((d) => d.supersedes);
  return frame("DECISIONS supersedes", root, `${count(hits.length, "record")} that replace an earlier one`, {
    after: listed(hits, (d) => `${d.date}  ${title(d.title, 40)} → ${title(d.supersedes!, 36)}`, "decisions supersedes --all", { whole, most: 12 }),
  });
}

// --- epics ------------------------------------------------------------------

/** Nothing of it is left to do: what was not refused is all closed. */
const finished = (e: EpicRow) => e.total > 0 && !e.open && !e.active && !e.held;
const progress = (e: EpicRow) => [share(e.closed - e.refused, e.total - e.refused), ...(e.open + e.active ? [`${e.open + e.active} open`] : []), ...(e.held ? [`${e.held} held`] : [])];

export function epicsFrame(root: string, r: EpicsReport): Frame {
  if (!r.epics.length) return { name: "EPICS", about: 'none declared: [epic.NAME] where = "…" in .haystack (docs/haystack/epics.md)', aspects: [] };
  const done = r.epics.filter(finished);
  const [shown, more] = rows(r.epics.filter((e) => !finished(e)).sort((a, b) => b.open + b.active - (a.open + a.active)), "epics --all");
  const t = r.totals;
  return frame("EPICS", root, `${count(r.epics.length, "epic")}: ${t.closed - t.refused} of ${t.work - t.refused} items in the register done`, {
    wide: Math.max(...shown.map((e) => e.name.length), 0),
    aspects: [
      ...shown.map((e) => ({ name: e.name, value: progress(e) })),
      ...(done.length ? [{ name: "finished", value: `${count(done.length, "epic")}: ${few(done.map((e) => e.name))}` }] : []),
      ...(r.uncovered.length ? [{ name: "uncovered", value: `${count(r.uncovered.length, "item")} in no epic` }] : []),
      ...(r.overlaps.length ? [{ name: "overlaps", value: `${count(r.overlaps.length, "item")} in two or more epics` }] : []),
      way("hs epics NAME lists what is open in one"),
    ],
    after: more,
  });
}

export function epicsWord(root: string, word: string, r: EpicsReport, items: Item[], mine: (i: Item) => boolean, whole: boolean): Frame {
  const by = new Map(items.map((i) => [i.id, i]));
  const list = (lines: string[], headline: string) => frame(`EPICS ${word}`, root, headline, { after: lines });
  const again = `epics ${word} --all`;
  if (word === "finished") {
    const done = r.epics.filter(finished);
    return list(listed(done, (e) => `${e.name}  ${progress(e).join(" · ")}`, again, { whole, most: 12 }), `${count(done.length, "epic")} with nothing left`);
  }
  if (word === "uncovered") return list(listed(r.uncovered, (id) => itemLine(by.get(id)!), again, { whole, most: 12 }), `${count(r.uncovered.length, "item")} in no epic`);
  if (word === "overlaps") return list(listed(r.overlaps, (o) => `${o.id}  in ${o.epics.join(", ")}`, again, { whole, most: 12 }), `${count(r.overlaps.length, "item")} in two or more epics`);
  const e = r.epics.find((x) => x.name === word)!;
  const open = openWork(items).filter(mine);
  const state = stateIn(items);
  const held = items.filter((i) => isWork(i) && state(i) === "held" && mine(i));
  return frame(`EPICS ${word}`, root, progress(e).join(", "), {
    lede: e.about ? [title(e.about, 100)] : [],
    after: [...listed(open, (i) => itemLine(i), again, { whole, most: 12 }), ...(held.length ? [`held: ${few(held.map((i) => i.id), whole ? held.length : 5)}`] : []), ...(e.where ? [`picks: ${e.where}`] : [])],
  });
}

// --- streams ----------------------------------------------------------------

export interface StreamRow { name: string; about?: string; where: string; open: number }

export function streamsFrame(root: string, out: StreamRow[], unsorted: Item[]): Frame {
  const [shown, more] = rows([...out].sort((a, b) => b.open - a.open), "streams --all", 10);
  const total = out.reduce((n, s) => n + s.open, unsorted.length);
  return frame("STREAMS", root, `${count(total, "open item")} in ${count(out.length, "stream")}`, {
    wide: Math.max(...shown.map((s) => s.name.length), 0),
    aspects: [
      ...shown.map((s) => ({ name: s.name, theirs: true, value: s.about ? `${`${s.open} open`.padEnd(9)} ${title(s.about, 44)}` : `${s.open} open` })),
      ...(unsorted.length ? [{ name: "unsorted", value: `${`${unsorted.length} open`.padEnd(9)} in no stream` }] : []),
      way("hs streams NAME lists one's items"),
    ],
    after: more,
  });
}

export function streamWord(root: string, name: string, where: string | undefined, open: Item[], whole: boolean): Frame {
  return frame(`STREAMS ${name}`, root, `${open.length} open`, {
    after: [...listed(open, (i) => itemLine(i), `streams ${name} --all`, { whole, most: 12 }), where ? `picks: ${where}` : "what no stream picks"],
  });
}

// --- kanban -----------------------------------------------------------------

/** The word each column is typed by. */
export const columnWord = (c: Column) => slug(c.title) || c.title;

export function kanbanFrame(root: string, cols: Column[], by: string, sprint?: string): Frame {
  const total = cols.reduce((n, c) => n + c.total, 0);
  const [shown, more] = rows([...cols].sort((a, b) => (by === "state" ? 0 : b.total - a.total)), `kanban${by === "state" ? "" : ` --by ${by}`} --all`, 6);
  const moving = shown.filter((c) => c.total && c.title !== "closed").length;
  // What is left of the screen, shared between the columns that move.
  const cards = Math.max(1, Math.min(3, Math.floor((12 - shown.length) / (moving || 1))));
  return frame("KANBAN", root, `${sprint ? `SPRINT ${sprint}: ` : ""}${count(total, "item")} by ${by}`, {
    wide: Math.max(...shown.map((c) => columnWord(c).length), 0),
    aspects: [
      ...shown.map((c) => ({ name: columnWord(c), value: c.total ? count(c.total, "item") : "none", lines: c.title === "closed" ? [] : c.cards.slice(0, cards).map((i) => itemLine(i, 50)) })),
      way("hs kanban COLUMN lists one", "--all draws the board"),
    ],
    after: more,
  });
}

export function kanbanColumn(root: string, c: Column, whole: boolean): Frame {
  const word = columnWord(c);
  // Closed is given newest last: the newest are the ones shown.
  const cards = c.title === "closed" ? [...c.cards].reverse() : c.cards;
  return frame(`KANBAN ${word}`, root, `${count(c.total, "item")}${c.title === "closed" ? ", newest first" : ""}`, { after: listed(cards, (i) => itemLine(i), `kanban ${word} --all`, { whole, most: 12 }) });
}

// --- tidy -------------------------------------------------------------------

/** tidy() keeps the ten closest pairs: ten may be more than ten. */
const pairs = (t: Tidy) => (t.lookalikes.length >= 10 ? `the ${t.lookalikes.length} closest pairs` : count(t.lookalikes.length, "pair"));

export function tidyFrame(root: string, t: Tidy, items: Item[], partial: string[]): Frame {
  const what = new Map(items.map((i) => [i.id, i.what]));
  const nothing = !t.lookalikes.length && !t.ownerless.length && !t.unplaced.length && !t.mixed.length;
  return frame("TIDY", root, nothing ? "✓ nothing to tidy" : "grooming to do in the open items", {
    aspects: [
      ...(t.lookalikes.length ? [{ name: "lookalikes", value: `${pairs(t)} that read alike`, lines: listed(t.lookalikes, (l) => `${l.a} ~ ${l.b} · ${title(what.get(l.a) ?? "", 46)}`, "tidy lookalikes", { most: 3 }) }] : []),
      ...(t.ownerless.length ? [{ name: "ownerless", value: `${t.ownerless.length} with no owner: ${few(t.ownerless, 4)}` }] : []),
      ...(t.unplaced.length ? [{ name: "unplaced", value: `${t.unplaced.length} with no capability: ${few(t.unplaced, 4)}` }] : []),
      ...(t.mixed.length ? [{ name: "partly", value: `${t.mixed.length} say a part is done: ${few(t.mixed.map((m) => m.id), 4)}` }] : []),
      ...(nothing ? [] : [way("hs tidy WORD lists one", "--all prints everything")]),
    ],
    after: partial,
  });
}

export function tidyWord(root: string, word: string, t: Tidy, items: Item[], whole: boolean): Frame {
  const by = new Map(items.map((i) => [i.id, i]));
  const view = (headline: string, after: string[]) => frame(`TIDY ${word}`, root, headline, { after });
  const again = `tidy ${word} --all`;
  if (word === "lookalikes") return view(`${pairs(t)} that read alike: check, then merge or reword one`, listed(t.lookalikes, (l) => `${l.a} ~ ${l.b} · ${title(by.get(l.a)?.what ?? "", 40)} ~ ${title(by.get(l.b)?.what ?? "", 40)}`, again, { whole, most: 12 }));
  if (word === "partly") return view(`${count(t.mixed.length, "item")} say a part is done`, whole ? t.mixed.flatMap((m) => [`${m.id}  ${m.says}`, ...m.propose.map((p) => `  ${p}`)]) : [...listed(t.mixed, (m) => `${m.id}  ${title(m.says, 70)}`, again, { most: 12 }), ...(t.mixed.length ? [`close that part, give the rest a row of its own: ${again} has the commands`] : [])]);
  const ids = word === "ownerless" ? t.ownerless : t.unplaced;
  return view(`${count(ids.length, "item")} with no ${word === "ownerless" ? "owner" : "capability"}`, listed(ids, (id) => itemLine(by.get(id)!), again, { whole, most: 12 }));
}

// --- trend ------------------------------------------------------------------

export interface Series { name: string; values: number[]; spark: string }

export function trendFrame(root: string, all: Series[]): Frame {
  if (!all.length) return { name: "TREND", about: "nothing to trend: no ratchet (a number that may only get better) and no measure is declared", aspects: [] };
  const read = all.filter((s) => s.values.length);
  const unread = all.filter((s) => !s.values.length).map((s) => s.name);
  const [shown, more] = rows(read, "trend --all", 10);
  return frame("TREND", root, read.length ? `${read.length} of ${count(all.length, "ratchet or measure", "ratchets and measures")} read` : "no reading taken yet", {
    wide: Math.max(...shown.map((s) => s.name.length), 0),
    aspects: [...shown.map((s) => ({ name: s.name, theirs: true, value: `${s.spark}  now ${s.values.at(-1)}, ${count(s.values.length, "reading")}` })), way("hs measure NAME --trend shows its readings by revision")],
    after: [...more, ...(unread.length ? [`${unread.length} with no reading yet: ${few(unread, 3)} (hs measure takes them)`] : [])],
  });
}

// --- baselines --------------------------------------------------------------

export interface HeldFile { path: string; valid: boolean; gated: boolean; held: [string, unknown][] }

const fileLine = (f: HeldFile) => `${f.path} · ${count(f.held.length, "number")}`;
const groups = (files: HeldFile[]) => ({
  checked: files.filter((f) => f.valid && f.gated),
  unchecked: files.filter((f) => f.valid && !f.gated).sort((a, b) => b.held.length - a.held.length),
  invalid: files.filter((f) => !f.valid),
});
const MEANS: Record<string, string> = { checked: "a ratchet checks", unchecked: "no ratchet checks", invalid: "not valid JSON" };

export function baselinesFrame(root: string, files: HeldFile[]): Frame {
  if (!files.length) return { name: "BASELINES", about: "no file of numbers that a check keeps was found (named \"**/*{baseline,ratchet,census}*.json\")", aspects: [] };
  const g = groups(files);
  // A list of names or a map of ids is kept the same way and holds no number (NS-851).
  const none = files.filter((f) => f.valid && !f.held.length).length;
  return frame("BASELINES", root, `${count(files.length - none, "file")} of numbers that may not get worse${none ? `, and ${none} with no number in ${none === 1 ? "it" : "them"}` : ""}`, {
    aspects: [
      ...(g.invalid.length ? [{ name: "invalid", value: `${g.invalid.length} not valid JSON`, lines: listed(g.invalid, (f) => f.path, "baselines invalid --all", { most: 3 }) }] : []),
      { name: "checked", value: g.checked.length ? `${g.checked.length} that a ratchet checks` : "none: no ratchet reads any of them" },
      ...(g.unchecked.length ? [{ name: "unchecked", value: `${g.unchecked.length} that no ratchet checks, the largest first`, lines: listed(g.unchecked, fileLine, "baselines unchecked --all", { most: 6 }) }, way("hs ratchets add NAME --command CMD --apply checks one")] : []),
    ],
  });
}

export function baselinesWord(root: string, word: string, files: HeldFile[], whole: boolean): Frame {
  const all = groups(files)[word as "checked"];
  return frame(`BASELINES ${word}`, root, `${count(all.length, "file")}: ${MEANS[word]}`, { after: listed(all, (f) => (f.valid ? fileLine(f) : f.path), `baselines ${word} --all`, { whole, most: 12 }) });
}

// --- burnzone ---------------------------------------------------------------

/** What keeps items out, without the ids it names, most common first. */
function reasons(near: Near[]): [string, string[]][] {
  const by = new Map<string, string[]>();
  for (const n of near) {
    const why = n.out.replace(/ [A-Z]+-\d+.*$/, "").replace(/waits on .*/, "waits on other items");
    (by.get(why) ?? by.set(why, []).get(why)!).push(n.id);
  }
  return [...by].sort((a, b) => b[1].length - a[1].length);
}
const ready = (b: Burnable) => `${b.id} ${b.pri}${b.inSprint ? " in the sprint" : ""} · ${title(b.what, 48)}`;
const keptOut = ([why, ids]: [string, string[]]) => `${String(ids.length).padStart(4)}  ${title(why, 50)}  (${few(ids, 2)})`;

export function burnzoneFrame(root: string, z: { in: Burnable[]; near: Near[] }): Frame {
  return frame("BURNZONE", root, `${z.in.length ? count(z.in.length, "item") : "no item"} an agent may take with nobody watching`, {
    aspects: [
      ...(z.in.length ? [{ name: "ready", value: `${z.in.length}`, lines: listed(z.in, ready, "burnzone ready --all", { most: 5 }) }] : []),
      ...(z.near.length ? [{ name: "near", value: `${z.near.length} kept out, by why`, lines: listed(reasons(z.near), keptOut, "burnzone near --all", { most: 4 }) }] : []),
      way("hs burnzone --all gives every id"),
    ],
    after: [],
  });
}

export function burnzoneWord(root: string, word: string, z: { in: Burnable[]; near: Near[] }, whole: boolean): Frame {
  if (word === "ready") return frame("BURNZONE ready", root, `${count(z.in.length, "item")} to take`, { after: listed(z.in, (b) => `${ready(b)} · ${b.checkable.join(", ")}`, "burnzone ready --all", { whole, most: 12 }) });
  return frame("BURNZONE near", root, `${count(z.near.length, "item")} kept out`, { after: listed(reasons(z.near), ([why, ids]) => (whole ? `${why}: ${ids.join(" ")}` : keptOut([why, ids])), "burnzone near --all", { whole, most: 12 }) });
}

// --- initiatives ------------------------------------------------------------

export const VERDICTS = ["missed", "unknown", "met"] as const;
const MARK = { met: "✓", missed: "✗", unknown: "?" } as const;
const round = (n: number) => String(Math.round(n * 100) / 100);
const judged = (j: Judgement, twice: string[]) =>
  `${MARK[j.verdict]} ${j.initiative}  ${j.verdict === "unknown" ? title(j.why ?? "", 56) : `${j.measure} ${round(j.start!)} → ${round(j.now!)}, needed ${j.needed! >= 0 ? "+" : ""}${round(j.needed!)}`}${twice.includes(j.initiative) ? " · missed twice running" : ""}`;

export function initiativesFrame(root: string, sprint: { id: string; start: string; end: string }, js: Judgement[], twice: string[]): Frame {
  const by = (v: string) => js.filter((j) => j.verdict === v);
  const aspects: Aspect[] = [];
  for (const v of VERDICTS) {
    const all = by(v);
    if (!all.length) continue;
    // Met ones ask nothing of the reader: their names are enough.
    aspects.push(v === "met" ? { name: v, value: `${all.length}: ${few(all.map((j) => j.initiative), 6)}` } : { name: v, value: `${all.length}`, lines: listed(all, (j) => judged(j, twice), `initiatives ${v} --all`, { most: 4 }) });
  }
  return frame("INITIATIVES", root, `${sprint.id}, ${sprint.start} → ${sprint.end}: ${by("met").length} of ${js.length} met`, { aspects: [...aspects, way("hs initiatives --all says each in full")] });
}

export function initiativesWord(root: string, word: string, js: Judgement[], describe: (j: Judgement) => string, whole: boolean): Frame {
  const all = js.filter((j) => j.verdict === word);
  return frame(`INITIATIVES ${word}`, root, `${all.length} ${word}`, { after: listed(all, (j) => `${MARK[j.verdict]} ${describe(j)}`, `initiatives ${word} --all`, { whole, most: 12 }) });
}
