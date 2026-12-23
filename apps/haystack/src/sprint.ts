// Streams and sprints: the register organised into work streams, and a sprint planned from each by
// severity × prevalence. A stream is a selector (packages/lang) in .haystack:
//
//   [stream.experience]
//   about = "pals, the pages and terminals, the overall feel"
//   where = "capability in (pals, page) or tag = ux"
//
// An item belongs to the first stream whose selector picks it. A sprint is a Markdown file (docs/sprints/S-4.md)
// that `hs sprint plan --apply` writes and people may edit: hs reads its ids back. While a sprint runs, its items
// rise in the plan (+15, "in sprint S-4"), and `hs sprint` shows how far each stream has got.
//
// Severity: how much it hurts. Priority (P0 8, P1 4, P2 2, P3 1), half again for a defect.
// Prevalence: how widespread it is.
//   - the open items in the same capability (pressure on that area);
//   - look-alikes (the same thing filed again);
//   - what it unblocks;
//   - untriaged notes that mention it.
//   prevalence = 1 + log2(1 + area/3 + 2·lookalikes + unblocks + notes).

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unknownFields, type Fields } from "../../../packages/lang/src/select.ts";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { baseFields, epicMembership } from "./epics.ts";
import { effectiveOf } from "./effective.ts";
import { facetOf, type HealthConfig } from "./facets.ts";
import { gitText } from "./git.ts";
import { plan, type Candidate } from "./plan.ts";
import { ITEM_FIELDS, closedNotDelivered, readRegister, isDelivered, itemSelector, type Item } from "./register.ts";

export interface Stream {
  name: string;
  about?: string;
  where: string;
}

export const UNSORTED = "unsorted";

export function streamsOf(config: HaystackConfig): Stream[] {
  return Object.entries((config as { stream?: Record<string, { about?: string; where: string }> }).stream ?? {}).map(([name, s]) => ({ name, about: s.about, where: s.where }));
}

/** An item's fields as a selector reads them. `stream` needs `which` (streamOf) and `epic` needs `epics` (epicMembership); without them the field is unset. */
export function itemFields(i: Item, health?: HealthConfig, which?: (i: Item) => string, epics?: (i: Item) => string[]): Fields {
  const base = baseFields(i, health);
  return (f) => (f === "stream" ? which?.(i) : f === "epic" ? epics?.(i) : base(f));
}

/** What a selector, `--by` and `--fields` read items through: the health config (facets) and the stream of each item. */
export interface View {
  health?: HealthConfig;
  which?: (i: Item) => string;
  /** The epics an item is in (epics.ts): a multi-valued field. */
  epics?: (i: Item) => string[];
}

/** The view of a repository's config. */
export function viewOf(config: HaystackConfig): View {
  const health = (config as { health?: HealthConfig }).health;
  return { health, which: streamOf(streamsOf(config), health), epics: epicMembership(config, (i) => baseFields(i, health)) };
}

/** One item's values for a field: a list field gives each value, a missing one gives none. */
export function valuesOf(i: Item, field: string, view: View = {}): string[] {
  const v = itemFields(i, view.health, view.which, view.epics)(field);
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

/** A field items cannot have is an error that names the fields there are (never silence): one list, ITEM_FIELDS. */
export function checkFields(fields: string[]): void {
  unknownFields(fields, ITEM_FIELDS);
}

export interface Tally {
  by: string[];
  counts: { key: Record<string, string>; n: number }[];
}

const PRIORITY = /^P(\d+)$/;

/** Counts the items by one field or more (NS-412); a multi-valued field counts each value, a missing one is "(none)". */
export function tally(items: Item[], by: string[], view: View = {}): Tally {
  if (!by.length) throw new Error("by needs at least one field");
  checkFields(by);
  const counts = new Map<string, { key: Record<string, string>; n: number }>();
  for (const i of items) {
    let keys: Record<string, string>[] = [{}];
    for (const f of by) {
      const vs = valuesOf(i, f, view);
      keys = keys.flatMap((k) => (vs.length ? vs : ["(none)"]).map((v) => ({ ...k, [f]: v })));
    }
    for (const key of keys) {
      const id = JSON.stringify(by.map((f) => key[f]));
      const c = counts.get(id) ?? counts.set(id, { key, n: 0 }).get(id)!;
      c.n++;
    }
  }
  const text = (k: Record<string, string>) => by.map((f) => k[f]!).join("\u0000");
  const rank = (k: Record<string, string>) => (by.length === 1 && by[0] === "pri" ? Number(PRIORITY.exec(k.pri!)?.[1] ?? 99) : 0);
  const list = [...counts.values()].sort((a, b) => (by.length === 1 && by[0] === "pri" ? rank(a.key) - rank(b.key) : b.n - a.n) || text(a.key).localeCompare(text(b.key)));
  return { by, counts: list };
}

/** The `where` selector over items, as the kernel and the command both read it: any item field, `stream` included. */
export function whereOf(src: string | undefined, view: View = {}): (i: Item) => boolean {
  if (!src) return () => true;
  const pick = itemSelector(src);
  return (i) => pick(itemFields(i, view.health, view.which, view.epics));
}

/** The same, from a config (hs burnzone --where). */
export function itemPicker(src: string, config: HaystackConfig): (i: Item) => boolean {
  return whereOf(src, viewOf(config));
}

/** Which stream each item is in: the first whose selector picks it, else unsorted. */
export function streamOf(streams: Stream[], health?: HealthConfig): (i: Item) => string {
  const preds = streams.map((s) => ({ name: s.name, pick: itemSelector(s.where, { inStream: true }) }));
  return (i) => preds.find((p) => p.pick(baseFields(i, health)))?.name ?? UNSORTED;
}

const SEV: Record<string, number> = { P0: 8, P1: 4, P2: 2, P3: 1 };

export interface Pick {
  id: string;
  what: string;
  pri: string;
  kind: string;
  stream: string;
  for: "agent" | "human";
  /** The register says a person does it. An empty owner is nobody's yet (NS-714). */
  person?: true;
  severity: number;
  prevalence: number;
  score: number;
  why: string[];
  /** NS-706: what says some of it may be done already, when something does. */
  begun?: string;
}

/** Marks the picks that later commits or closed items already name, from the rows of the report `begun`. */
export function markBegun(picks: Pick[], rows: { id: string; commits: number; last_commit: string | null; closed_items: string | null }[]): Pick[] {
  const by = new Map(rows.map((r) => [r.id, r]));
  return picks.map((p) => {
    const r = by.get(p.id);
    if (!r) return p;
    const cited = r.closed_items?.split(" ") ?? [];
    const last = r.last_commit ?? "";
    return { ...p, begun: [r.commits ? `${r.commits} commit${r.commits === 1 ? "" : "s"} since it was filed name${r.commits === 1 ? "s" : ""} it, the last "${last.length > 70 ? `${last.slice(0, 69)}…` : last}"` : "", cited.length ? `closed ${cited.slice(0, 3).join(", ")}${cited.length > 3 ? ` and ${cited.length - 3} more` : ""} cite${cited.length === 1 ? "s" : ""} it` : ""].filter(Boolean).join("; ") };
  });
}

export interface SprintSignals {
  lookalikes?: Map<string, number>;
  notes?: string[];
}

/** Ranks every ready item in each stream by severity × prevalence. */
export function rank(items: Item[], streams: Stream[], s: SprintSignals = {}, health?: HealthConfig): Pick[] {
  const which = streamOf(streams, health);
  const p = plan(items);
  const openIn = new Map<string, number>();
  const eff = effectiveOf(items);
  for (const i of items) if (i.state !== "closed" && eff.get(i.id)!.state !== "held" && i.kind !== "initiative" && i.capability) openIn.set(i.capability, (openIn.get(i.capability) ?? 0) + 1);
  const notes = (s.notes ?? []).map((n) => n.toLowerCase());
  return p.next
    .map((c: Candidate) => {
      const i = c.item as Item;
      const facet = facetOf(i, health);
      const severity = (SEV[i.pri?.toUpperCase()] ?? 1.5) * (facet === "defects" ? 1.5 : 1);
      const area = i.capability ? (openIn.get(i.capability) ?? 1) - 1 : 0;
      const alike = s.lookalikes?.get(i.id) ?? 0;
      const mentioned = notes.filter((n) => n.includes(i.id.toLowerCase())).length;
      const prevalence = 1 + Math.log2(1 + area / 3 + 2 * alike + c.unblocks.length + mentioned);
      const why = [
        `${i.pri || "no priority"}${facet === "defects" ? " defect" : facet ? ` ${facet === "features" ? "feature" : "debt"}` : ""}`,
        area ? `${area} more open in ${i.capability}` : "",
        alike ? `${alike} look-alike${alike === 1 ? "" : "s"}` : "",
        c.unblocks.length ? `unblocks ${c.unblocks.length}` : "",
        mentioned ? `in ${mentioned} note${mentioned === 1 ? "" : "s"}` : "",
      ].filter(Boolean);
      return { id: i.id, what: i.what, pri: i.pri, kind: i.kind, stream: which(i), for: c.for, ...(i.owner === "human" ? { person: true as const } : {}), severity, prevalence: Math.round(prevalence * 100) / 100, score: Math.round(severity * prevalence * 100) / 100, why };
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, undefined, { numeric: true }));
}

/** A sprint: the top `size` of each stream. Work a person must do stays in, marked; it is often what unblocks the rest. */
export function planSprint(picks: Pick[], streams: Stream[], size = 6): Map<string, Pick[]> {
  const out = new Map<string, Pick[]>();
  for (const s of [...streams.map((x) => x.name), UNSORTED]) {
    const mine = picks.filter((p) => p.stream === s).slice(0, size);
    if (mine.length) out.set(s, mine);
  }
  return out;
}

// ---- The sprint file ----

export interface Sprint {
  id: string;
  path: string;
  start: string;
  end: string;
  /** Cycled: frozen as a record, no longer running. */
  closed?: string;
  streams: { name: string; about?: string; ids: string[] }[];
}

export const sprintDir = (config: HaystackConfig) => (config as { sprint?: { dir?: string } }).sprint?.dir ?? "docs/sprints";
const sprintDays = (config: HaystackConfig) => (config as { sprint?: { days?: number } }).sprint?.days ?? 14;

/** A heading of several words is a stream when items are under it, and prose when none are. */
const holds = (s: Sprint["streams"][number]) => s.ids.length > 0 || !/\s/.test(s.name);

export function parseSprint(text: string, path: string): Sprint | null {
  const head = /^# Sprint (S-\d+)\b.*?(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/m.exec(text);
  if (!head) return null;
  const streams: Sprint["streams"] = [];
  for (const line of text.split("\n")) {
    const h = /^## (\S.*?)(?:\s+[—-]\s+(.*))?\s*$/.exec(line);
    // The retro and the review a sprint gathers are not streams.
    if (h && (h[1] === "Review" || h[1] === "Retro")) break;
    if (h) streams.push({ name: h[1]!, about: h[2], ids: [] });
    const item = /^\s*- \[[ xX]\] \*{0,2}([A-Z][A-Z0-9]*-\d+)/.exec(line);
    if (item && streams.length) streams.at(-1)!.ids.push(item[1]!);
  }
  const closed = /^_Closed on (\d{4}-\d{2}-\d{2})/m.exec(text)?.[1];
  return { id: head[1]!, path, start: head[2]!, end: head[3]!, ...(closed ? { closed } : {}), streams: streams.filter(holds) };
}

/** All sprints, oldest first. */
export function readSprints(root: string, config: HaystackConfig): Sprint[] {
  const dir = join(root, sprintDir(config));
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^S-\d+\.md$/.test(f))
    .map((f) => parseSprint(readFileSync(join(dir, f), "utf8"), join(sprintDir(config), f)))
    .filter((s): s is Sprint => !!s)
    .sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
}

export interface SprintWindow { id: string; from: Date; to: Date }

/**
 * The closed sprints as they ran, latest first (NS-691): each ends at its tag, or without one at the end of the day it
 * says it closed on, and starts where the one before it ended.
 */
export function closedWindows(root: string, config: HaystackConfig): SprintWindow[] {
  const tags = new Map((gitText(root, "for-each-ref", "--format=%(refname:lstrip=2) %(*committerdate:iso-strict)%(committerdate:iso-strict)", "refs/tags/sprint") ?? "").split("\n").map((l) => l.split(" ") as [string, string]));
  const ends = readSprints(root, config)
    .filter((s) => s.closed)
    .map((s) => ({ id: s.id, start: new Date(`${s.start}T00:00:00Z`), to: new Date(tags.get(`sprint/${s.id}`) ?? `${s.closed}T23:59:59Z`) }))
    .sort((a, b) => a.to.getTime() - b.to.getTime());
  return ends.map((s, k) => ({ id: s.id, from: ends[k - 1]?.to ?? s.start, to: s.to })).reverse();
}

/** The sprint running today, if any. */
export function currentSprint(root: string, config: HaystackConfig, now = new Date()): Sprint | undefined {
  const today = now.toISOString().slice(0, 10);
  return readSprints(root, config).filter((s) => !s.closed && s.start <= today && today <= s.end).at(-1);
}

export function renderSprintFile(id: string, start: Date, config: HaystackConfig, streams: Stream[], sprint: Map<string, Pick[]>, exits: Record<string, string> = {}): string {
  const end = new Date(start.getTime() + (sprintDays(config) - 1) * 86_400_000);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const out = [`# Sprint ${id}: ${day(start)} → ${day(end)}`, "", "_Planned by `hs sprint plan`: each stream's ready items by severity × prevalence. Edit freely; hs reads the ids back. Closing an item in the register is what counts._", ""];
  for (const [name, picks] of sprint) {
    const about = streams.find((s) => s.name === name)?.about;
    out.push(`## ${name}${about ? ` — ${about}` : ""}`, "");
    if (exits[name]) out.push(`**Exit:** ${exits[name]}`, "");
    for (const p of picks) out.push(`- [ ] **${p.id}** ${p.pri} ${p.kind}${p.person ? " · a person's" : ""}: ${p.what}  `, `  _${p.severity} × ${p.prevalence} = ${p.score}: ${p.why.join(", ")}_`, ...(p.begun ? [`  _look first at what is left: ${p.begun} → hs context ${p.id}_`] : []));
    out.push("");
  }
  return out.join("\n");
}

export function writeSprint(root: string, config: HaystackConfig, text: string): string {
  const dir = join(root, sprintDir(config));
  mkdirSync(dir, { recursive: true });
  const n = readSprints(root, config).reduce((m, s) => Math.max(m, Number(s.id.slice(2))), 0) + 1;
  const path = join(sprintDir(config), `S-${n}.md`);
  writeFileSync(join(root, path), text.replace(/^# Sprint S-[\d?]+/m, `# Sprint S-${n}`));
  return path;
}

/** How far a sprint has got, per stream, from the register (closed is done). Held (iced) items are not planned work (NS-513): shown apart, not counted in done/total. */
export function progress(s: Sprint, items: Item[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const eff = effectiveOf(items);
  return s.streams.map((st) => {
    const held = st.ids.filter((id) => { const i = byId.get(id); return !!i && i.state !== "closed" && eff.get(id)!.state === "held"; });
    const planned = st.ids.filter((id) => !held.includes(id));
    const done = planned.filter((id) => { const i = byId.get(id); return !!i && isDelivered(i); });
    return { stream: st.name, done: done.length, total: planned.length, open: planned.filter((id) => !done.includes(id) && !(byId.get(id) && closedNotDelivered(byId.get(id)!))), held };
  });
}

/** What the plan lifts: the running sprint's ids, if a sprint is running. */
export function sprintLift(root: string, config: HaystackConfig, now = new Date()): { id: string; ids: Set<string> } | undefined {
  const s = currentSprint(root, config, now);
  return s ? { id: s.id, ids: new Set(s.streams.flatMap((x) => x.ids)) } : undefined;
}

// ---- The ceremony: hs sprint cycle ----

export interface Cycle {
  closing: Sprint;
  done: string[];
  /** Unfinished and still open: carried into the next sprint, in their streams. */
  carried: string[];
  /** Unfinished but held or gone: left behind, said why. */
  dropped: { id: string; why: string }[];
  next: { id: string; text: string; sprint: Map<string, Pick[]> };
  review: string;
}

/**
 * Closes a sprint and plans the next: what got done, what carries over (first in each stream), then each stream
 * filled to `size` with the best new picks. Nothing is written here; the CLI writes, tags and freezes.
 */
export function cycle(closing: Sprint, items: Item[], picks: Pick[], streams: Stream[], config: HaystackConfig, o: { now?: Date; size?: number } = {}): Cycle {
  const now = o.now ?? new Date();
  const byId = new Map(items.map((i) => [i.id, i]));
  const eff = effectiveOf(items);
  const ids = closing.streams.flatMap((x) => x.ids);
  const done = ids.filter((id) => { const i = byId.get(id); return !!i && isDelivered(i); });
  const dropped = ids
    .filter((id) => !done.includes(id))
    .flatMap((id) => {
      const i = byId.get(id);
      if (i && closedNotDelivered(i)) return [{ id, why: `closed as ${i.disposition}, not delivered` }];
      return !i ? [{ id, why: "no longer in the register" }] : eff.get(id)!.state === "held" ? [{ id, why: eff.get(id)!.heldWhy!.replace("held: its own state", "held on purpose") }] : [];
    });
  const carried = ids.filter((id) => !done.includes(id) && !dropped.some((d) => d.id === id));
  // Carried items keep their place at the top of their stream; the rest is filled from the ranking.
  const size = o.size ?? 6;
  const which = streamOf(streams, (config as { health?: HealthConfig }).health);
  const sprint = new Map<string, Pick[]>();
  const pickOf = (id: string): Pick => {
    const p = picks.find((x) => x.id === id);
    if (p) return { ...p, why: ["carried over", ...p.why] };
    const i = byId.get(id)!;
    return { id, what: i.what, pri: i.pri, kind: i.kind, stream: which(i), for: i.owner === "agent" ? "agent" : "human", ...(i.owner === "human" ? { person: true as const } : {}), severity: 0, prevalence: 0, score: 0, why: ["carried over (blocked or in progress now)"] };
  };
  for (const s of [...streams.map((x) => x.name), UNSORTED]) {
    const carry = carried.map(pickOf).filter((p) => p.stream === s);
    const fresh = picks.filter((p) => p.stream === s && !carried.includes(p.id) && !done.includes(p.id)).slice(0, Math.max(0, size - carry.length));
    if (carry.length || fresh.length) sprint.set(s, [...carry, ...fresh]);
  }
  const n = Number(closing.id.slice(2)) + 1;
  const day = now.toISOString().slice(0, 10);
  const review = [
    "",
    `## Review`,
    "",
    `_Closed on ${day} by \`hs sprint cycle\` (tagged sprint/${closing.id}). Frozen: a record, no longer running._`,
    "",
    `- **Done (${done.length} of ${ids.length}):** ${done.join(", ") || "nothing"}`,
    `- **Carried into S-${n} (${carried.length}):** ${carried.join(", ") || "nothing"}`,
    ...(dropped.length ? [`- **Left behind:** ${dropped.map((d) => `${d.id} (${d.why})`).join(", ")}`] : []),
    "",
  ].join("\n");
  return { closing, done, carried, dropped, review, next: { id: `S-${n}`, text: renderSprintFile(`S-${n}`, now, config, streams, sprint), sprint } };
}

// ---- The funnel (NS-449): work goes through the sprint ----

export type Scope = "strict" | "warn" | "off";

/** [sprint] scope: strict refuses, warn notes on stderr (the default), off is silent. */
export function scopeOf(config: HaystackConfig): Scope {
  const s = (config as { sprint?: { scope?: string } }).sprint?.scope ?? "warn";
  if (s !== "strict" && s !== "warn" && s !== "off") throw new Error(`[sprint] scope = "${s}": expected "strict", "warn" or "off"`);
  return s;
}

export interface Funnel {
  scope: Scope;
  /** The running sprint, if one is. */
  sprint?: string;
  items: { id: string; where: "sprint" | "hotfix" | "outside" }[];
  outside: string[];
}

/**
 * Where each id stands against the running sprint: listed in it (under a stream or ## Added), tagged #hotfix, or outside.
 * `items` overrides the register read from `root` (a landing judges the register it is about to publish).
 */
export async function funnel(root: string, config: HaystackConfig, ids: string[], now = new Date(), items?: Item[]): Promise<Funnel> {
  const scope = scopeOf(config);
  const running = currentSprint(root, config, now);
  const listed = new Set(running?.streams.flatMap((s) => s.ids) ?? []);
  const register = items ?? (await readRegister(root, (config as { register?: never }).register).then((f) => f.items).catch(() => [] as Item[]));
  const hot = new Set(register.filter((i) => (i.tags ?? []).includes("hotfix") || /(^|\s)#hotfix\b/i.test(i.what)).map((i) => i.id));
  const placed = [...new Set(ids)].map((id) => ({ id, where: listed.has(id) ? ("sprint" as const) : hot.has(id) ? ("hotfix" as const) : ("outside" as const) }));
  return { scope, ...(running ? { sprint: running.id } : {}), items: placed, outside: placed.filter((p) => p.where === "outside").map((p) => p.id) };
}

/** The refusal (or note): one line per id outside, naming both ways through. */
export function funnelText(f: Funnel): string {
  if (!f.sprint) return `no sprint is running, so ${f.outside.join(", ")} cannot enter one: start one with hs sprint plan --apply, or tag it #hotfix`;
  return f.outside.map((id) => `${id} is not in ${f.sprint}: hs sprint add ${id} --reason "…" --apply, or tag it #hotfix`).join("\n");
}

/** Applies the scope to a check: strict throws, warn writes the note to stderr (and only while a sprint runs), off is silent. */
export function enforceFunnel(f: Funnel, say: (s: string) => void = (s) => console.error(`note: ${s}`)): void {
  if (!f.outside.length || f.scope === "off") return;
  if (f.scope === "strict") throw new Error(funnelText(f));
  if (f.sprint) say(funnelText(f));
}

// ---- hs sprint add ----

const shorten = (s: string, n = 100) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

/** The sprint text with these lines at the end of a section, or in that section, made with its note before ## Review / ## Retro (else at the end). */
export function addUnder(text: string, heading: string, note: string, lines: string[]): string {
  const rows = text.split("\n");
  const at = rows.findIndex((l) => l.trimEnd() === `## ${heading}`);
  if (at >= 0) {
    let end = rows.findIndex((l, i) => i > at && /^## /.test(l));
    if (end < 0) end = rows.length;
    let last = end - 1;
    while (last > at && !rows[last]!.trim()) last--;
    const added = [...(/^\s*- /.test(rows[last]!) ? [] : [""]), ...lines, ...(end < rows.length && last + 1 === end ? [""] : [])];
    rows.splice(last + 1, 0, ...added);
    return rows.join("\n");
  }
  const block = [`## ${heading}`, "", `_${note}_`, "", ...lines, ""];
  const stop = rows.findIndex((l) => /^## (Review|Retro)\b/.test(l));
  if (stop < 0) {
    while (rows.length && !rows.at(-1)!.trim()) rows.pop();
    return [...rows, "", ...block].join("\n");
  }
  rows.splice(stop, 0, ...block);
  return rows.join("\n");
}

export const addToSprint = (text: string, lines: string[]): string => addUnder(text, "Added", "Unplanned work, each with the date and why.", lines);

export interface SprintAdd {
  sprint: Sprint;
  /** Ids that were already in the sprint (nothing is written for them). */
  already: string[];
  lines: string[];
  text: string;
}

/** Plans `hs sprint add`: refuses an unknown id; an id already in the sprint is said so and skipped. */
export function planSprintAdd(sprint: Sprint, text: string, ids: string[], items: Item[], reason: string, day: string): SprintAdd {
  const why = reason.replace(/\s+/g, " ").trim();
  if (!why) throw new Error('hs sprint add needs --reason R: why this work enters the sprint now (it is recorded under ## Added)');
  const byId = new Map(items.map((i) => [i.id, i]));
  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length) throw new Error(`no such item: ${unknown.join(", ")} (hs register shows the ids)`);
  const listed = new Set(sprint.streams.flatMap((s) => s.ids));
  const already = ids.filter((id) => listed.has(id));
  const fresh = [...new Set(ids)].filter((id) => !listed.has(id));
  const lines = fresh.map((id) => { const i = byId.get(id)!; return `- [ ] **${id}** ${i.pri || "P?"} ${i.kind || "item"}: ${shorten(i.what)} — added ${day}: ${why}`; });
  return { sprint, already, lines, text: lines.length ? addToSprint(text, lines) : text };
}
