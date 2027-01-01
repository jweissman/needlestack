// The atlas: a feature map of the repository's capabilities with the register
// rolled up onto it. Authored as Markdown so people edit it like docs:
//
//   ## I. Experience — what people see
//   ### A. Viewport
//   #### 1. Navigation
//   - `viewport.zoom` Zoom and pan — pinch, wheel and keyboard
//
// Headings nest (## aspect, ### section, #### and deeper); list lines naming a
// capability id in backticks are leaves. Register items attach by their
// `capability` column. Labels (I., A., 1., a.) are kept when written and
// assigned when not. Without an atlas file, one is derived from capability
// paths such as `experience/viewport/zoom`.

import type { Outside } from "./outside-tests.ts";
import { meter } from "./style.ts";
import type { Capability as ProvidedCapability } from "../../../packages/provider/src/index.ts";
import { closedNotDelivered } from "./register-item.ts";
import type { Item } from "./register-item.ts";
import { stateIn } from "./effective.ts";
import { emojiFor, padTo, writtenEmoji } from "./emoji.ts";
import { parsePin, type AtlasPin } from "./pin-syntax.ts";

export interface AtlasCapability {
  id: string;
  title: string;
  description?: string;
  line?: number;
  /** `- pin: CLAIM → FILE › TEST` lines nested under it. */
  pins?: AtlasPin[];
  /** A projected feature: met (its item is closed) or wanted (still open). An authored one: retired, by a `- retired: WHY` line (NS-796). */
  status?: "met" | "wanted" | "retired";
  /** Why it was retired, in the map's words. It stays so that the items that cite it stay mapped. */
  retired?: string;
  /** Pins a provider vouches for under this capability (NS-317): counted beside `pins`, checked by their provider. */
  provided?: AtlasPin[];
}

export interface AtlasNode {
  label: string;
  /** Dotted label path, e.g. "I.A.2". */
  path: string;
  title: string;
  description?: string;
  /** Written in the heading, or chosen from the title's keywords. */
  emoji?: string;
  /** A name register items may use for this node itself (`### A. Travel \`travel\``): a broad family, not a leaf. */
  key?: string;
  depth: number;
  line?: number;
  children: AtlasNode[];
  capabilities: AtlasCapability[];
}

export interface Atlas {
  source: string | null;
  roots: AtlasNode[];
  /** The tests that providers list, by file (NS-1154): what a pin may name in a language hs runs nothing of. */
  outside?: ReadonlyMap<string, Outside>;
}

export interface Rollup {
  items: number;
  /** Neither closed nor held, as every report counts open work (NS-816). */
  open: number;
  held: number;
  closed: number;
  /** Of the closed, those not delivered: a wontfix, a duplicate, superseded (NS-753). */
  refused: number;
  defects: number;
  wanted: number;
  urgent: number;
  /** Capabilities no item is filed under. Quiet is readiness's word: none asks for anything there. */
  unfiled: number;
  capabilities: number;
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV"];
/** A, B, … Z, AA, AB, …: never repeats, so a 27th section is not a second A (NS-325 found it at scale). */
const letters = (index: number, base: number): string => (index >= 26 ? letters(Math.floor(index / 26) - 1, base) : "") + String.fromCharCode(base + (index % 26));
export function labelFor(depth: number, index: number): string {
  if (depth === 0) return ROMAN[index] ?? String(index + 1);
  if (depth === 1) return letters(index, 65);
  if (depth === 2) return String(index + 1);
  return letters(index, 97);
}

const LABEL = /^((?:[IVXLC]+|[A-Z]|\d+|[a-z]))[.)]\s+(.*)$/;
const CAPABILITY = /^\s*[-*]\s+`([^`]+)`\s*(.*)$/;
const RETIRED = /^(\s*)[-*]\s+retired:\s*(.*)$/;
const PIN = /^(\s*)[-*]\s+pin(?:\s+`([^`]*)`)?:\s*(.*)$/;

function splitTitle(text: string): { title: string; description?: string } {
  const [title, ...rest] = text.split(/\s+[—–]\s+|\s+--\s+/);
  return { title: title!.trim(), description: rest.length ? rest.join(" — ").trim() : undefined };
}

export interface AtlasIssue {
  line: number;
  message: string;
}

/** Parses an authored atlas. Problems are returned, not thrown, so lint can report them all. */
export function parseAtlas(text: string, source: string): { atlas: Atlas; issues: AtlasIssue[] } {
  const roots: AtlasNode[] = [];
  const stack: AtlasNode[] = [];
  const issues: AtlasIssue[] = [];
  const seen = new Map<string, number>();
  const pinIds = new Map<string, number>();
  let lastDepth = -1;
  let lastCap: AtlasCapability | undefined;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const heading = /^(#{2,6})\s+(.*)$/.exec(raw);
    if (heading) {
      const depth = heading[1]!.length - 2;
      if (depth > lastDepth + 1) issues.push({ line, message: `heading jumps from level ${lastDepth + 2} to ${depth + 2}` });
      lastDepth = depth;
      while (stack.length > depth) stack.pop();
      const siblings = depth === 0 ? roots : (stack.at(-1)?.children ?? roots);
      const keyed = /\s+`([^`]+)`\s*$/.exec(heading[2]!);
      const text = (keyed ? heading[2]!.slice(0, keyed.index) : heading[2]!).trim();
      const m = LABEL.exec(text);
      const label = m ? m[1]! : labelFor(depth, siblings.length);
      const split = splitTitle(m ? m[2]! : text);
      const written = writtenEmoji(split.title);
      const parent = stack.at(-1);
      const node: AtlasNode = {
        label, path: parent ? `${parent.path}.${label}` : label, title: written.title, description: split.description,
        emoji: written.emoji ?? emojiFor(`${written.title} ${split.description ?? ""}`), depth, line, children: [], capabilities: [],
        ...(keyed ? { key: keyed[1]!.trim() } : {}),
      };
      if (node.key) {
        if (seen.has(node.key)) issues.push({ line, message: `${node.key} is also listed at line ${seen.get(node.key)}` });
        seen.set(node.key, line);
      }
      if (siblings.some((s) => s.label === label)) issues.push({ line, message: `label ${node.path} is used twice` });
      siblings.push(node);
      stack.length = depth;
      stack.push(node);
      lastCap = undefined;
      return;
    }
    const pinLine = PIN.exec(raw);
    if (pinLine) {
      if (!lastCap || !pinLine[1]) {
        issues.push({ line, message: "pin is not nested under a capability" });
        return;
      }
      const pin = parsePin(pinLine[3]!.trim(), lastCap.id, pinLine[2]);
      if (typeof pin === "string") {
        issues.push({ line, message: pin });
        return;
      }
      if (pinIds.has(pin.id))
        issues.push({ line, message: `pin ${pin.id} is also listed at line ${pinIds.get(pin.id)}${pinLine[2] === undefined ? "; if both are meant, name one: - pin `ID`: …" : ""}` });
      pinIds.set(pin.id, line);
      (lastCap.pins ??= []).push({ ...pin, line });
      return;
    }
    const retired = RETIRED.exec(raw);
    if (retired) {
      const why = retired[2]!.trim();
      if (!lastCap || !retired[1]) issues.push({ line, message: "retired is not nested under a capability" });
      else if (!why) issues.push({ line, message: `capability ${lastCap.id} is retired without saying why` });
      else Object.assign(lastCap, { status: "retired", retired: why });
      return;
    }
    const cap = CAPABILITY.exec(raw);
    if (!cap) return;
    const id = cap[1]!.trim();
    if (!stack.length) {
      issues.push({ line, message: `capability ${id} is outside any section` });
      return;
    }
    if (seen.has(id)) issues.push({ line, message: `capability ${id} is also listed at line ${seen.get(id)}` });
    seen.set(id, line);
    const { title, description } = splitTitle(cap[2]!.trim() || id);
    lastCap = { id, title, description, line };
    stack.at(-1)!.capabilities.push(lastCap);
  });
  if (!roots.length) issues.push({ line: 1, message: "no ## headings: an atlas needs at least one aspect" });
  return { atlas: { source, roots }, issues };
}

// Register sections that sort by kind or state, not by area; they say nothing about where a capability lives.
const NOT_AN_AREA = /^(defects?|bugs?|issues?|wanted|requirements?|directions?|initiatives?|support|open|closed|done|active|held|backlog|archive|todo|tasks?|items?|register|notes?)$/i;

/** A register section as an area name: "2. Runtime" → "Runtime"; undefined when it sorts by kind or state. */
export function areaOf(section: string | undefined): string | undefined {
  const name = (section ?? "").replace(/^\s*(?:[0-9]+|[IVX]+|[A-Z])[.)]\s+/, "").trim();
  return name && !NOT_AN_AREA.test(name) ? name : undefined;
}

/**
 * Without an authored atlas: a tree from capability paths ("a/b/c" or "a.b.c"). A flat capability sits under the
 * register section its items are written in ("## 1. Parser"), when those sections name areas; else one aspect.
 */
export function deriveAtlas(items: (Pick<Item, "capability"> & { section?: string })[]): Atlas {
  const roots: AtlasNode[] = [];
  const caps = [...new Set(items.map((i) => i.capability).filter((c): c is string => !!c))].sort();
  const home = (cap: string) => {
    const count = new Map<string, number>();
    for (const i of items) if (i.capability === cap && areaOf(i.section)) count.set(areaOf(i.section)!, (count.get(areaOf(i.section)!) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  for (const cap of caps) {
    const parts = cap.split(/[/.]/).filter(Boolean);
    // Paths become the hierarchy; flat names sit under their register section, or share one aspect.
    const path = parts.length > 1 ? parts.slice(0, -1) : [home(cap) ?? "ungrouped capabilities"];
    let level = roots;
    let parent: AtlasNode | undefined;
    path.forEach((name, depth) => {
      let node = level.find((n) => n.title === name);
      if (!node) {
        const label = labelFor(depth, level.length);
        node = { label, path: parent ? `${parent.path}.${label}` : label, title: name, emoji: emojiFor(name), depth, children: [], capabilities: [] };
        level.push(node);
      }
      parent = node;
      level = node.children;
    });
    parent!.capabilities.push({ id: cap, title: parts.at(-1)! });
  }
  return { source: null, roots };
}

export function capabilitiesOf(node: AtlasNode): AtlasCapability[] {
  return [...node.capabilities, ...node.children.flatMap(capabilitiesOf)];
}

export function allCapabilities(atlas: Atlas): Map<string, { cap: AtlasCapability; trail: AtlasNode[] }> {
  const out = new Map<string, { cap: AtlasCapability; trail: AtlasNode[] }>();
  const walk = (n: AtlasNode, trail: AtlasNode[]) => {
    for (const c of n.capabilities) out.set(c.id, { cap: c, trail: [...trail, n] });
    for (const child of n.children) walk(child, [...trail, n]);
  };
  for (const r of atlas.roots) walk(r, []);
  return out;
}

/** Where a register item's capability lands: a leaf capability, or a node it names (by key or alias). */
export interface Place {
  cap?: string;
  node?: string;
}

/**
 * Resolves the names a register uses: a capability id; a node's key; or an alias from [atlas] aliases, which points
 * at either. Nothing is guessed from titles, and an item lands in one place only (NS-271).
 */
export function placer(atlas: Atlas, aliases: Record<string, string> = {}): (name: string | undefined) => Place | undefined {
  const caps = allCapabilities(atlas);
  const nodes = new Map<string, string>();
  const walk = (n: AtlasNode) => {
    nodes.set(n.path, n.path);
    if (n.key) nodes.set(n.key, n.path);
    n.children.forEach(walk);
  };
  atlas.roots.forEach(walk);
  const direct = (name: string): Place | undefined =>
    caps.has(name) ? { cap: name } : nodes.has(name) && !/^[IVXLC]+(\.|$)/.test(name) ? { node: nodes.get(name)! } : undefined;
  const target = (name: string): Place | undefined => (caps.has(name) ? { cap: name } : nodes.has(name) ? { node: nodes.get(name)! } : undefined);
  return (name) => (!name ? undefined : (direct(name) ?? (aliases[name] ? target(aliases[name]!) : undefined)));
}

const URGENT = /^P[01]$/i;
const isDefect = (i: Item) => i.kind === "defect" || i.kind === "friction";
const isWanted = (i: Item) => i.kind === "requirement" || i.kind === "direction";

export function rollup(items: Item[], capIds: string[]): Rollup {
  const set = new Set(capIds);
  return tally(items.filter((i) => i.kind !== "initiative" && i.capability && set.has(i.capability)), capIds, items, stateIn(items));
}

/** Open, as every report counts it: neither closed nor held (NS-816, openWork in effective.ts). */
const isOpen = (state: string) => state !== "closed" && state !== "held";
type StateOf = (i: Item) => string;

/** A rollup of the items already chosen (`mine`); `all` says which capabilities have none. */
/** `all` is every item, or the set of capabilities any item names (a view passes the set, built once: NS-325). */
function tally(mine: Item[], capIds: string[], all: Item[] | Set<string>, state: StateOf): Rollup {
  const used = all instanceof Set ? all : new Set(all.map((i) => i.capability).filter((c): c is string => !!c));
  const open = mine.filter((i) => isOpen(state(i)));
  const held = mine.filter((i) => state(i) === "held").length;
  return {
    items: mine.length,
    open: open.length,
    held,
    closed: mine.length - open.length - held,
    refused: mine.filter(closedNotDelivered).length,
    defects: open.filter(isDefect).length,
    wanted: open.filter(isWanted).length,
    urgent: open.filter((i) => URGENT.test(i.pri)).length,
    unfiled: capIds.filter((c) => !used.has(c)).length,
    capabilities: capIds.length,
  };
}

export interface AtlasView {
  source: string | null;
  derived: boolean;
  /** Proof coverage: capabilities with at least one pin, and pins in all. */
  totals: Rollup & { aspects: number; sections: number; pinned: number; pins: number };
  nodes: (Omit<AtlasNode, "children" | "capabilities"> & {
    rollup: Rollup;
    /** Items filed against this node itself (a broad family), apart from the rollup of everything below it. */
    direct: Item[];
    capabilities: (AtlasCapability & { rollup: Rollup; items: Item[] })[];
    children: AtlasView["nodes"];
  })[];
  unmapped: Item[];
  /** Said when provided parts come from an accepted result older than HEAD, or the last attempt failed. */
  stale?: string;
}

export function atlasView(atlas: Atlas, items: Item[], aliases: Record<string, string> = {}): AtlasView {
  // An item that is itself a leaf (a projected atlas's feature or scenario) is its own capability.
  const leaves = allCapabilities(atlas);
  const state = stateIn(items);
  const work = items.filter((i) => i.kind !== "initiative").map((i) => (i.capability || (i.kind !== "feature" && !leaves.has(i.id)) ? i : { ...i, capability: i.id }));
  // Where each item lands; the item itself keeps the register's own word.
  const place = placer(atlas, aliases);
  // An item that names no place lands by a hashtag that is a group's key (`#parser` → Parser), never by a guess.
  const byTag = (i: Item) => (i.tags ?? []).map((t) => place(t)).find((p) => p?.node);
  const at = new Map(work.map((i) => [i, place(i.capability) ?? (i.capability ? undefined : byTag(i))] as const));
  // Rollups count items by where they land, so an aliased item counts once, under its target.
  const filed = new Set(work.map((i) => at.get(i)?.cap).filter((c): c is string => !!c));
  // Indexes built once, so a node's rollup costs its own items, not the whole register (NS-325: this was
  // nodes × items, and each tally capabilities × items).
  const order = new Map(work.map((i, k) => [i, k]));
  const byCap = new Map<string, Item[]>();
  const byNode = new Map<string, Item[]>();
  for (const i of work) {
    const p = at.get(i);
    if (p?.cap) (byCap.get(p.cap) ?? byCap.set(p.cap, []).get(p.cap)!).push(i);
    else if (p?.node) (byNode.get(p.node) ?? byNode.set(p.node, []).get(p.node)!).push(i);
  }
  const under = (n: AtlasNode) => {
    const mine = capabilitiesOf(n).flatMap((c) => byCap.get(c.id) ?? []);
    for (const [node, items] of byNode) if (node === n.path || node.startsWith(`${n.path}.`)) mine.push(...items);
    return [...new Set(mine)].sort((a, b) => order.get(a)! - order.get(b)!);
  };
  const view = (n: AtlasNode): AtlasView["nodes"][number] => ({
    label: n.label,
    path: n.path,
    title: n.title,
    description: n.description,
    emoji: n.emoji,
    ...(n.key ? { key: n.key } : {}),
    depth: n.depth,
    line: n.line,
    rollup: tally(under(n), capabilitiesOf(n).map((c) => c.id), filed, state),
    direct: byNode.get(n.path) ?? [],
    capabilities: n.capabilities.map((c) => {
      const mine = byCap.get(c.id) ?? [];
      return { ...c, rollup: tally(mine, [c.id], filed, state), items: mine };
    }),
    children: n.children.map(view),
  });
  const known = allCapabilities(atlas);
  const nodes = atlas.roots.map(view);
  const count = (ns: AtlasNode[], depth: number): number => ns.reduce((k, n) => k + (n.depth === depth ? 1 : 0) + count(n.children, depth), 0);
  return {
    source: atlas.source,
    derived: atlas.source === null,
    totals: {
      ...tally(work.filter((i) => at.get(i)), [...known.keys()], filed, state),
      aspects: atlas.roots.length,
      sections: count(atlas.roots, 1),
      pinned: [...known.values()].filter((k) => k.cap.pins?.length || k.cap.provided?.length).length,
      pins: [...known.values()].reduce((k, { cap }) => k + (cap.pins?.length ?? 0) + (cap.provided?.length ?? 0), 0),
    },
    nodes,
    unmapped: work.filter((i) => !at.get(i)),
  };
}

// ---------------------------------------------------------------------------

/** What was delivered, of what was not refused. */
const done = (r: Rollup): [number, number] => [r.closed - r.refused, r.items - r.refused];
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function summary(r: Rollup): string {
  if (!r.items) return "no items";
  const parts = [`${r.open} open`];
  if (r.held) parts.push(`${r.held} held`);
  if (r.defects) parts.push(`${r.defects} defect${r.defects === 1 ? "" : "s"}`);
  if (r.wanted) parts.push(`${r.wanted} wanted`);
  if (r.urgent) parts.push(`${r.urgent} P0/P1`);
  if (r.refused) parts.push(`${r.refused} refused`);
  return parts.join(" · ");
}

const pinCount = (c: AtlasCapability) => {
  const n = (c.pins?.length ?? 0) + (c.provided?.length ?? 0);
  return n ? `${n} pin${n === 1 ? "" : "s"}${c.provided?.length ? ` (${c.provided.length} provided)` : ""}` : "no pins";
};

export function renderAtlas(v: AtlasView, opts: { items?: boolean; open?: boolean; depth?: number; state?: StateOf } = {}): string {
  const state = opts.state ?? ((i: Item) => i.state);
  const t = v.totals;
  const out = [
    ...(v.stale ? [`⚠ ${v.stale}`] : []),
    `ATLAS  ${v.source ?? "derived from the register (add [atlas] source to author one)"} · ${t.aspects} aspects · ${t.sections} sections · ${t.capabilities} capabilities · ${t.items} items (${t.open} open${t.held ? `, ${t.held} held` : ""})${v.unmapped.length ? ` · ${v.unmapped.length} unmapped` : ""}${t.unfiled ? ` · ${t.unfiled} with none filed` : ""} · ${t.pinned}/${t.capabilities} pinned (${t.pins} pins)`,
    "",
  ];
  const walk = (n: AtlasView["nodes"][number]) => {
    if (opts.depth !== undefined && n.depth > opts.depth) return;
    if (opts.open && !n.rollup.open) return;
    const indent = "  ".repeat(n.depth);
    // Aspects read as headlines: "I. EXPERIENCE ✨".
    const name = n.depth === 0 ? n.title.toUpperCase() : n.title;
    const head = `${indent}${n.label}. ${name}${n.emoji ? ` ${n.emoji}` : ""}`;
    const here = n.direct.length ? ` · ${n.direct.length} filed here${n.key ? ` as ${n.key}` : ""}` : "";
    out.push(`${padTo(cut(head, 54), 54)} ${meter(...done(n.rollup))} ${done(n.rollup).join("/").padStart(6)}  ${summary(n.rollup)}${here}`);
    if (n.depth === 0 && n.description) out.push(`${indent}   ${cut(n.description, 90)}`);
    if (opts.items)
      for (const i of n.direct.filter((i) => !opts.open || isOpen(state(i))))
        out.push(`${indent}   ${i.state === "closed" ? "✓" : "○"} ${i.id.padEnd(7)} ${i.pri.padEnd(3)} ${i.kind.padEnd(11)} ${cut(i.what, 70)}`);
    for (const c of n.capabilities) {
      if (opts.open && !c.rollup.open) continue;
      const ci = `${indent}   ${c.id}`;
      const ci2 = c.status ? `${indent}   ${c.status === "met" ? "✓" : c.status === "retired" ? "·" : "○"} ${c.id} ${c.status}` : ci;
      out.push(`${cut(ci2, 54).padEnd(54)} ${" ".repeat(8)} ${done(c.rollup).join("/").padStart(6)}  ${c.rollup.items ? summary(c.rollup) : "nothing filed"} · ${pinCount(c)}`);
      if (opts.items) for (const p of [...(c.pins ?? []), ...(c.provided ?? [])]) out.push(`${indent}      ⚲ ${cut(p.claim, 50).padEnd(50)} → ${cut(p.proofs.map((x) => `${x.file} › ${x.test}`).join("; "), 60)}`);
      if (opts.items)
        for (const i of c.items.filter((i) => !opts.open || isOpen(state(i))))
          out.push(`${indent}      ${i.state === "closed" ? "✓" : "○"} ${i.id.padEnd(7)} ${i.pri.padEnd(3)} ${i.kind.padEnd(11)} ${cut(i.what, 70)}`);
    }
    for (const child of n.children) walk(child);
    if (n.depth === 0) out.push("");
  };
  for (const n of v.nodes) walk(n);
  if (v.unmapped.length) {
    out.push(`UNMAPPED  items whose capability is not in the atlas`);
    for (const i of v.unmapped.slice(0, 12)) out.push(`  ${i.id.padEnd(7)} ${(i.capability ?? "—").padEnd(14)} ${cut(i.what, 76)}`);
    if (v.unmapped.length > 12) out.push(`  … and ${v.unmapped.length - 12} more`);
  }
  return out.join("\n").trimEnd();
}

/**
 * The atlas as a projection of the register (the Kyrie shape): each feature item is a capability, its hashtags in
 * the order written are its place (`#parser #syntax` → Parser › Syntax), groups appear in the order the register
 * first uses them, and a `proof` column (`FILE › TEST`) is its pin. Other items roll up onto a feature by naming
 * its id as their capability. Nothing is authored twice: the register is the atlas.
 */
export function projectAtlas(items: (Pick<Item, "id" | "what" | "kind" | "tags" | "proof"> & Partial<Pick<Item, "state">>)[], kinds = ["feature"]): Atlas {
  const roots: AtlasNode[] = [];
  const title = (t: string) => t.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  for (const item of items.filter((i) => kinds.includes(i.kind))) {
    const path = item.tags?.length ? item.tags : ["ungrouped"];
    let level = roots;
    let parent: AtlasNode | undefined;
    path.forEach((tag, depth) => {
      let node = level.find((n) => n.title === title(tag));
      if (!node) {
        const label = labelFor(depth, level.length);
        // The tag is the group's key: an item tagged #parser that names no feature lands on Parser (NS-219).
        node = { label, path: parent ? `${parent.path}.${label}` : label, title: title(tag), emoji: emojiFor(tag), key: tag, depth, children: [], capabilities: [] };
        level.push(node);
      }
      parent = node;
      level = node.children;
    });
    const name = item.what.replace(/(?:^|\s)#[A-Za-z][\w-]*/g, "").replace(/\s+/g, " ").trim();
    const pin = item.proof ? parsePin(`${name} → ${item.proof}`, item.id) : undefined;
    parent!.capabilities.push({ id: item.id, title: name, ...(item.state ? { status: item.state === "closed" ? ("met" as const) : ("wanted" as const) } : {}), ...(pin && typeof pin !== "string" ? { pins: [pin] } : {}) });
  }
  return { source: "the register's feature items, by hashtag", roots };
}

type AtlasItems = (Pick<Item, "capability"> & Partial<Pick<Item, "id" | "what" | "kind" | "tags" | "proof" | "section" | "state">>)[];

/**
 * A provider's capability tree, as the same Atlas Markdown makes: each path element a heading, in the order first
 * given, and each capability a leaf under its path. Order is the provider's; labels are assigned.
 */
export function capabilityAtlas(source: string, caps: ProvidedCapability[]): Atlas {
  const roots: AtlasNode[] = [];
  for (const c of caps) {
    let level = roots;
    let parent: AtlasNode | undefined;
    const path = c.path?.length ? c.path : ["Capabilities"];
    path.forEach((title, depth) => {
      let node = level.find((n) => n.title === title);
      if (!node) {
        const label = labelFor(depth, level.length);
        node = { label, path: parent ? `${parent.path}.${label}` : label, title, depth, children: [], capabilities: [] };
        level.push(node);
      }
      parent = node;
      level = node.children;
    });
    parent!.capabilities.push({ id: c.id, title: c.title ?? c.id, ...(c.description ? { description: c.description } : {}) });
  }
  return { source, roots };
}

/** The atlas with each provided pin under its capability (a pin with no such capability is its provider's fault). */
export function withProvided(atlas: Atlas, pins: { name: string; capability: string; claim: string; holds?: boolean; proofs?: { file: string; test: string }[] }[], outside?: Atlas["outside"]): Atlas {
  if (outside?.size) atlas = { ...atlas, outside };
  if (!pins.length) return atlas;
  const by = new Map<string, AtlasPin[]>();
  for (const p of pins) (by.get(p.capability) ?? by.set(p.capability, []).get(p.capability)!).push({ id: p.name, claim: p.claim, proofs: p.proofs ?? [], ...(p.holds === undefined ? {} : { holds: p.holds }) });
  const node = (n: AtlasNode): AtlasNode => ({
    ...n,
    children: n.children.map(node),
    capabilities: n.capabilities.map((c) => (by.has(c.id) ? { ...c, provided: by.get(c.id) } : c)),
  });
  return { ...atlas, roots: atlas.roots.map(node) };
}

/** The authored atlas when configured (falling back if it is missing); else the register's feature items, projected; else one derived from capability paths. */
export async function loadAtlas(
  root: string,
  atlas: string | { source?: string; kinds?: string[] } | undefined,
  items: AtlasItems,
  /** Capabilities by provider, for a `provider:NAME` source (facts.ts gives this command's or the accepted ones). */
  provided: Record<string, ProvidedCapability[] | undefined> = {},
): Promise<Atlas> {
  const source = typeof atlas === "string" ? atlas : atlas?.source;
  // A provider may own the map (NS-317): no generated atlas on disk. Without its capabilities the map is empty, and
  // lint says so as an error.
  if (source?.startsWith("provider:")) return capabilityAtlas(source, provided[source.slice("provider:".length)] ?? []);
  // Which register kinds are the projected atlas's leaves (NS-219): features by default, or the repository's own word.
  const kinds = (typeof atlas === "object" && atlas?.kinds) || ["feature"];
  if (source) {
    const file = Bun.file(`${root}/${source}`);
    if (await file.exists()) return parseAtlas(await file.text(), source).atlas;
  }
  const features = items.filter((i): i is Item => kinds.includes(i.kind ?? "") && !!i.id);
  if (features.length) return projectAtlas(features, kinds);
  return deriveAtlas(items);
}
