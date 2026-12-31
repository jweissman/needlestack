// What hs knows of one name (NS-936): an item, an epic, a number to move, a capability or a word of ours, each as one entry of the same
// shape, every line with where it can be opened. info.ts draws it. Nothing is run; history is what git's subjects say.

import { dayOf } from "../../calendar.ts";
import { asReported, effectiveOf, openWork } from "../../effective.ts";
import { epicMembership, epicsOf, epicsReport, baseFields, type Epic } from "../../epics.ts";
import { facetOf } from "../../facets.ts";
import { readLanes } from "../../lanes.ts";
import type { RunContext } from "../../run-context.ts";
import { gitRaw } from "../../git.ts";
import { headShaFromFiles } from "../../gitmemo.ts";
import { whileSame } from "../../stays.ts";
import { GLOSS } from "../../gloss.ts";
import { allCapabilities, loadAtlas, placer, type Atlas } from "../../atlas.ts";
import { allPins } from "../../pins.ts";
import { readRegister, type Item } from "../../register.ts";
import { SAID_WORDS, saidWord } from "../../said-words.ts";
import { ideaOf, IDEAS, TOPICS, topicOf } from "../texts.ts";

export const KINDS = ["item", "epic", "initiative", "capability", "word"] as const;
export type Kind = (typeof KINDS)[number];
/** What a report names that the register does not have; tried in this order (_things.ts). */
export const THINGS = ["decision", "sprint", "landing", "lane", "file"] as const;
export type Thing = (typeof THINGS)[number];

export interface Line { text: string; source?: string }
export interface Entry {
  kind: Kind | Thing;
  name: string;
  /** What it is, in a sentence. */
  what: Line;
  stands: Line[];
  belongs: Line[];
  proof: Line[];
  lately: Line[];
  /** Commands that find out more, without "hs". */
  more: string[];
}

export interface Known {
  ctx: RunContext;
  items: Item[];
  atlas: Atlas;
}

export async function known(ctx: RunContext): Promise<Known> {
  const { items } = await readRegister(ctx.root, ctx.config.register);
  const source = ctx.config.atlas;
  const { readAtlas } = await import("../../facts.ts");
  const atlas = source ? (await readAtlas(ctx.root, ctx.config, items)).atlas : await loadAtlas(ctx.root, {}, items);
  return { ctx, items, atlas };
}

const DEFECT = /^(defect|feature)$/;
const word = (w: string) => (DEFECT.test(w) ? `${w}s` : w);
/** The words of ours that have an entry. */
export const wordsOfOurs = () => [...new Set([...Object.keys(GLOSS), ...Object.keys(TOPICS), ...[...IDEAS.matchAll(/^ {2}([a-z]+) {2,}\S/gm)].map((m) => m[1]!), "defect", "feature", ...Object.keys(SAID_WORDS)])];

/** Every name there is an entry for, by kind. */
export function names({ ctx, items, atlas }: Known): Record<Kind, string[]> {
  return {
    item: items.map((i) => i.id),
    epic: epicsOf(ctx.config, items).map((e) => e.name),
    initiative: Object.keys(ctx.config.initiative ?? {}),
    capability: [...new Set([...allCapabilities(atlas).keys(), ...items.flatMap((i) => (i.capability ? [i.capability] : []))])],
    word: wordsOfOurs(),
  };
}

/** Where the line that declares a pin is, so that it can be opened; where hs cannot tell, the command that shows the pin. */
function pinAt({ atlas }: Known): (id: string) => string {
  const lines = new Map<string, number>();
  for (const { cap } of allCapabilities(atlas).values()) for (const p of cap.pins ?? []) if (p.line) lines.set(p.id, p.line);
  return (id) => (atlas.source && lines.has(id) ? `${atlas.source}:${lines.get(id)}` : `hs pins ${id}`);
}

/** The entries a name has: none, one, or one for each thing it means. A name is matched without regard to case where no other is exactly it. */
export async function entries(k: Known, name: string, kind?: Kind): Promise<Entry[]> {
  const all = names(k);
  const found = (kind ? [kind] : KINDS).flatMap((is) => {
    const same = all[is].find((n) => n === name) ?? all[is].find((n) => n.toLowerCase() === name.toLowerCase()) ?? (is === "word" && topicOf(name.toLowerCase()) ? name.toLowerCase() : undefined);
    return same === undefined ? [] : [[is, same] as const];
  });
  // An initiative's row is an item and an epic: it is read as the epic, which says all the row does.
  const epic = found.find(([is]) => is === "epic");
  const one = found.filter(([is, n]) => !(is === "item" && epic && n === epic[1]));
  const make = { item: itemEntry, epic: epicEntry, initiative: initiativeEntry, capability: capabilityEntry, word: wordEntry };
  return Promise.all(one.map(([is, n]) => make[is](k, n)));
}

const at = (i: Item) => `${i.source}:${i.line}`;
const itemLineOf = (i: Item): Line => ({ text: `${i.id} ${i.state} ${i.pri || "-"} ${i.what.replace(/\*\*/g, "")}`, source: at(i) });
/** Open first, then by priority: what is left to do is read before what is done. */
const byWant = (a: Item, b: Item) => Number(a.state === "closed") - Number(b.state === "closed") || (a.pri || "P9").localeCompare(b.pri || "P9");

/** Commits whose subject names one of `ids`, newest first. */
function commitsNaming(root: string, ids: string[]): Line[] {
  if (!ids.length) return [];
  const want = new Set(ids);
  // All of them: a thousand commits are two days of a busy repository (NS-1001). git looks for one name faster than we read every subject.
  const grep = ids.length === 1 ? ["-F", `--grep=${ids[0]}`] : [];
  const head = headShaFromFiles(root);
  const read = () => gitRaw(root, "log", ...grep, "--format=%h%x09%cs%x09%s") ?? "";
  const log = head ? whileSame(`log\0${root}\0${head}\0${grep}`, [], read) : read(); // the past of a commit does not change
  return log.split("\n").flatMap((l) => {
    const [sha, day, ...subject] = l.split("\t");
    const said = subject.join("\t");
    return (said.match(/(?<![\w-])[A-Z][A-Z0-9]*-\d+(?![\w-])/g) ?? []).some((id) => want.has(id)) ? [{ text: `${day} ${said}`, source: sha! }] : [];
  });
}

function whereItStands({ items }: Known, i: Item): Line[] {
  const eff = effectiveOf(items).get(i.id)!;
  const out: Line[] = [{ text: `${eff.state}${i.said && i.said !== i.state ? ` (${i.said})` : ""} · ${i.pri || "no priority"} ${i.kind}${i.owner ? ` · for ${i.owner}` : ""}`, source: at(i) }];
  if (eff.heldWhy) out.push({ text: eff.heldWhy });
  if (eff.blockers.length) out.push({ text: `waits on ${eff.blockers.map((b) => b.id).join(", ")}`, source: `hs register show ${eff.blockers[0]!.id}` });
  return out;
}

async function sprintLine({ ctx }: Known, id: string): Promise<Line[]> {
  const { currentSprint } = await import("../../sprint.ts");
  const s = currentSprint(ctx.root, ctx.config);
  if (!s) return [];
  return [{ text: `${s.streams.some((x) => x.ids.includes(id)) ? "in" : "not in"} the running sprint ${s.id}`, source: "hs sprint" }];
}

async function itemEntry(k: Known, id: string): Promise<Entry> {
  const { ctx, items, atlas } = k;
  const i = items.find((x) => x.id === id)!;
  const { proofOf } = await import("../../explain.ts");
  const proofs = await proofOf({ root: ctx.root, item: i, atlas, ids: new Set(items.map((x) => x.id)) });
  const epics = epicMembership(ctx.config, (x) => baseFields(x, (ctx.config as { health?: Parameters<typeof baseFields>[1] }).health))(i);
  const needed = items.filter((x) => x.needs.includes(i.id));
  const belongs: Line[] = [
    ...(i.capability ? [{ text: `capability ${i.capability}`, source: `hs info capability ${i.capability}` }] : []),
    ...epics.map((e) => ({ text: `epic ${e}`, source: `hs info epic ${e}` })),
    ...(i.needs.length ? [{ text: `needs ${i.needs.join(", ")}`, source: at(i) }] : []),
    ...(needed.length ? [{ text: `needed by ${needed.map((x) => x.id).join(", ")}` }] : []),
  ];
  const opens = pinAt(k);
  const proof: Line[] = proofs.list.map((p) => ({ text: p.kind === "pin" ? `${p.says}, ${p.via}: ${p.claim}` : `${p.says}: ${p.via}`, source: p.kind === "pin" ? opens(p.name) : p.name }));
  if (proofs.list.length && !proofs.proven) proof.unshift({ text: "nothing passing is on record" });
  return {
    kind: "item",
    name: i.id,
    what: { text: i.what, source: `${at(i)}${i.section ? `, ${i.section}` : ""}` },
    stands: [...whereItStands(k, i), ...(await sprintLine(k, i.id))],
    belongs,
    proof: proof.length ? proof : [{ text: "no pin or test proves this yet" }],
    lately: commitsNaming(ctx.root, [i.id]),
    more: [`register show ${i.id} --why`, `context ${i.id}`, `register history ${i.id}`],
  };
}

/** The pins under each of these capabilities, counted: what stands behind the work. */
function pinsUnder({ atlas }: Known, mine: Item[]): Line[] {
  const all = allCapabilities(atlas);
  const counts = new Map<string, number>();
  for (const i of mine) if (i.capability) counts.set(i.capability, (counts.get(i.capability) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => {
    const cap = all.get(name)?.cap;
    const n = (cap?.pins?.length ?? 0) + (cap?.provided?.length ?? 0);
    return { text: `${n} pin${n === 1 ? "" : "s"} under capability ${name}`, source: cap?.line && atlas.source ? `${atlas.source}:${cap.line}` : `hs info capability ${name}` };
  });
}

async function epicEntry(k: Known, name: string): Promise<Entry> {
  const { ctx, items } = k;
  const health = (ctx.config as { health?: Parameters<typeof baseFields>[1] }).health;
  const epic: Epic = epicsOf(ctx.config, items).find((e) => e.name === name)!;
  const member = epicMembership(ctx.config, (i) => baseFields(i, health));
  const read = asReported(items);
  const mine = read.filter((i) => member(i).includes(name)).sort(byWant);
  const row = epicsReport(read, [epic], (i) => member(i).filter((n) => n === name)).epics[0]!;
  const own = items.find((i) => i.id === name && i.kind === "initiative");
  return {
    kind: "epic",
    name,
    what: { text: epic.about ?? `the items where ${epic.where}`, source: own ? at(own) : `.haystack [epic.${name}]` },
    stands: [
      ...(own ? [{ text: `an initiative, ${own.state}`, source: at(own) }] : []),
      { text: row.total ? `${row.percent}% delivered: ${row.closed} of ${row.total} closed · ${row.open} open · ${row.active} active · ${row.held} held` : "no item is in it", source: `hs epics ${name}` },
    ],
    belongs: mine.map(itemLineOf),
    proof: pinsUnder(k, mine),
    lately: commitsNaming(ctx.root, [name, ...mine.map((i) => i.id)]),
    more: [`epics ${name}`, `register --where "epic = ${name}"`, ...(mine[0] ? [`info ${mine[0].id}`] : [])],
  };
}

async function initiativeEntry({ ctx }: Known, name: string): Promise<Entry> {
  const def = ctx.config.initiative![name]!;
  const { readings } = await import("../../measure.ts");
  const last = readings(ctx.root, { kind: "measure", name: def.measure }).at(-1);
  return {
    kind: "initiative",
    name,
    what: { text: `a number to move a little each sprint: ${def.measure}, by ${def.per_sprint}`, source: `.haystack [initiative.${name}]` },
    stands: [{ text: last ? `${def.measure} was ${last.value} at ${dayOf(last.at)}` : `${def.measure} has no reading yet`, source: `hs measure ${def.measure}` }],
    belongs: [],
    proof: [],
    lately: [],
    more: ["sprint initiatives", `measure ${def.measure} --trend`, "help initiative"],
  };
}

/** What the atlas says of a capability, and where; the items' word alone where the atlas has none. */
function capabilityWhat({ atlas }: Known, name: string): { what: Line; lines: Line[] } {
  const found = allCapabilities(atlas).get(name);
  if (!found) return { what: { text: "a capability that items name and the feature map does not have", source: atlas.source ?? "the register" }, lines: [] };
  const { cap, trail } = found;
  const source = atlas.source && cap.line ? `${atlas.source}:${cap.line}` : (atlas.source ?? "the register");
  const text = [cap.title, cap.description].filter(Boolean).join(". ");
  return { what: { text, source }, lines: [{ text: `in ${trail.map((n) => n.title).join(" / ")}`, source }, ...(cap.retired ? [{ text: `retired: ${cap.retired}`, source }] : [])] };
}

async function capabilityPins(k: Known, name: string): Promise<Line[]> {
  const { ctx, atlas } = k;
  const opens = pinAt(k);
  const { checkAtlasPins } = await import("../../pins.ts");
  const { lastProvided } = await import("../../providers.ts");
  // Those written in the map, which hs judges, and those a provider gives, as it last said of them (NS-1001).
  const pins = [...(await checkAtlasPins(ctx.root, atlas, ctx.revision)), ...lastProvided(ctx.root, ctx.config).flatMap((p) => p.pins)].filter((p) => p.capability === name);
  if (!pins.length) return [{ text: "no pin proves anything of it", source: "hs help pin" }];
  const broken = pins.filter((p) => !p.holds);
  return [
    { text: `${pins.length} pins${broken.length ? `, ${broken.length} not holding` : ""}`, source: `hs readiness ${name} pins` },
    ...[...broken, ...pins.filter((p) => p.holds)].map((p) => ({ text: `${p.holds ? "" : "does not hold: "}${p.claim}`, source: opens(p.name) })),
  ];
}

/** A state with what it means, as hs help states words it. */
const stateSaid = (state: string) => {
  const means = new RegExp(`^  ${state} +(.+)$`, "m").exec(TOPICS.states!)?.[1];
  return means ? `${state}: ${means}` : state;
};

async function capabilityEntry(k: Known, name: string): Promise<Entry> {
  const { ctx, items, atlas } = k;
  const place = placer(atlas, ctx.config.atlas?.aliases);
  const mine = asReported(items).filter((i) => i.kind !== "initiative" && (i.capability === name || place(i.capability)?.cap === name)).sort(byWant);
  const { what, lines } = capabilityWhat(k, name);
  const { readiness } = await import("../../readiness.ts");
  const state = (await readiness(ctx).catch(() => undefined))?.capabilities.find((c) => c.id === name)?.state;
  const open = openWork(mine).length;
  const closed = mine.filter((i) => i.state === "closed").length;
  const urgent = openWork(mine).filter((i) => /^P[01]$/i.test(i.pri) && facetOf(i) === "defects").length;
  return {
    kind: "capability",
    name,
    what,
    stands: [
      ...(state ? [{ text: stateSaid(state), source: "hs help states" }] : []),
      { text: `${mine.length} items name it: ${open} open${urgent ? ` (${urgent} urgent defect${urgent === 1 ? "" : "s"})` : ""}${mine.length > open + closed ? ` · ${mine.length - open - closed} held` : ""} · ${closed} closed`, source: `hs register --capability ${name}` },
      ...lines,
    ],
    belongs: mine.map(itemLineOf),
    proof: await capabilityPins(k, name),
    lately: commitsNaming(ctx.root, mine.map((i) => i.id)),
    more: [`readiness ${name}`, `register --capability ${name}`, `context ${name}`],
  };
}

interface Instances { list: string[]; source: string; command: string }

/** For each word that has things here: their names (or how many), where they are declared, and what lists them. */
async function instances(k: Known, w: string): Promise<Instances | undefined> {
  const { ctx, items, atlas } = k;
  const c = ctx.config;
  const declared = (of: Record<string, unknown> | undefined, section: string, command: string) => ({ list: Object.keys(of ?? {}), source: `.haystack [${section}.*]`, command });
  const counted = (n: number, what: string, source: string, command: string) => ({ list: n ? [`${n} ${what}`] : [], source, command });
  const health = (c as { health?: Parameters<typeof facetOf>[1] }).health;
  const facet = (f: string) => counted(openWork(items).filter((i) => facetOf(i, health) === f).length, "open", "the register", `${f} list`);
  const table: Record<string, () => Instances | Promise<Instances>> = {
    lane: async () => ({ list: (await readLanes(ctx.root)).map((l) => l.id), source: "hs lane list", command: "lane list" }),
    register: () => counted(items.length, "items", "the register", "register"),
    epic: () => ({ list: epicsOf(c, items).map((e) => e.name), source: ".haystack and the register", command: "register epics" }),
    capability: () => counted(allCapabilities(atlas).size, "in the feature map", atlas.source ?? "the register", "atlas"),
    pin: () => counted(allPins(atlas).length + Object.keys(c.pin ?? {}).length, "declared", atlas.source ?? ".haystack", "pins"),
    item: () => counted(items.length, "in the register", "the register", "register"),
    defects: () => facet("defects"),
    features: () => facet("features"),
    // There is no hs debt: its items are asked of the register.
    debt: () => ({ ...facet("debt"), command: 'register --where "facet = debt and state = open"' }),
    stream: () => declared(c.stream, "stream", "register streams"),
    ratchet: () => declared(c.ratchet, "ratchet", "ratchets"),
    gate: () => declared(c.gate, "gate", "help gate"),
    measure: () => declared(c.measure, "measure", "measure"),
    boundary: () => declared(c.boundary, "boundary", "boundaries"),
    task: () => declared(c.support, "support", "support"),
    initiative: () => declared(c.initiative, "initiative", "sprint initiatives"),
  };
  return table[w]?.();
}

/** A word's sentence, and the page it is from: its own, else the page of ideas, else the command of that name. */
function wordSaid(w: string): Line & { page?: string } {
  const page = topicOf(w);
  if (page) return { text: page.split("\n")[0]!.replace(/^[^—]*— /, ""), source: `hs help ${w}`, page: `help ${w}` };
  const idea = ideaOf(w);
  if (idea) return { text: idea, source: "hs help ideas", page: "help ideas" };
  const said = GLOSS[w] ? undefined : saidWord(w);
  if (said) return { text: said[0], source: `hs explain ${w}`, page: said[1].slice(3) };
  return { text: GLOSS[w]!, source: `hs help ${w}`, page: `help ${w}` };
}

async function wordEntry(k: Known, name: string): Promise<Entry> {
  const w = word(name);
  const { page, ...what } = wordSaid(w);
  const here = await instances(k, w);
  return {
    kind: "word",
    name,
    what,
    stands: [{ text: here ? (here.list.length ? `here: ${here.list.join(", ")}` : "none here yet") : "a word of hs's own: nothing in this repository is one", source: here?.source }],
    belongs: [],
    proof: [],
    lately: [],
    more: [...new Set([...(here ? [here.command] : []), ...(page ? [page] : []), "help ideas"])],
  };
}
