// What is so now, as tables beside what happened (NS-669, docs/decisions/2026-12-21-a-warehouse-of-facts.md, reopened).
//
// The register, the atlas, the ratchets and the records of hs proofs stay the authority. A question that names one of
// these tables gets it filled from them, in memory, for that question only: another lane has other files, so nothing here
// is kept in facts.db, which lanes share, and nothing can be out of date.

import type { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { allCapabilities, placer, type Atlas } from "./atlas.ts";
import { pickBoundary, place as placeItems } from "./domains.ts";
import { factsOf, lintFacts } from "./run-facts.ts";
import { measureRatchets, providedRatchets } from "./ratchets.ts";
import type { RunContext } from "./run-context.ts";
import { readAtlas } from "./facts.ts";
import { importGraph, moduleOf, type BoundaryConfig } from "./boundaries.ts";
import { gitRaw } from "./git.ts";
import { numberFiles, numbersIn } from "./item-history.ts";
import { counted, indexJob, indexZ, memoized, prefetch, statusJob, statusZ } from "./gitmemo.ts";
import { askOfChange, changesSince, leftAt, noBase, trunkOf, trunkRefJob } from "./git-trunk.ts";
import { listLanes, trunkTip } from "./lanes.ts";
import { CURRENT, type Name } from "./fact-tables.ts";
import { entering, observed, observing } from "./observation.ts";
import { journeys } from "./cold.ts";
import { asksOf } from "./pin-syntax.ts";
import { asReported } from "./effective.ts";
import { checkAtlasProofs, proofKey } from "./pins.ts";
import type { ProviderResult } from "./providers.ts";
import { JUDGED, known, worldOf, recordedReads } from "./proofs.ts";
import { readRegister } from "./register.ts";
import type { Coverage } from "./gold.ts";
import { kindOf } from "./source-reads.ts";
import { termsOf } from "./terms.ts";
import { lineCounts, relationsOf } from "./warehouse.ts";
import { readNotes } from "./notes.ts";
import { readDecisions } from "./decisions.ts";
import { readSprints, valuesOf, viewOf } from "./sprint.ts";
import { pauses } from "./phase.ts";

/** The repository's parts: [boundary.components], else the first boundary with edges, as `hs domains` chooses. */
export function componentsOf(config: RunContext["config"]): BoundaryConfig | undefined {
  const all = (config.boundary ?? {}) as Record<string, BoundaryConfig>;
  return all.components ?? all[pickBoundary(all)?.name ?? ""];
}

/** The other items an item's text names, each as a word of its own: NS-36 is not in NS-366. Read out of each text once: looking for every id in every text was 0.5 s of a brief (NS-788). */
export function namesIn(all: string[]): (item: { id: string; what: string }) => string {
  const ids = new Set(all);
  // An id with a dot, a stroke or a space in it is more than one word. It is looked for where its first word stands before such a mark: a pattern for each of an
  // adopter's 2,491 ids, tried on each of 8,900 texts, took 2.6 s of every question (NS-1090).
  const odd = all.filter((id) => !/^[\w-]+$/.test(id));
  const place = new Map(odd.map((id, i) => [id, i]));
  const byFirst = Map.groupBy(odd.filter((id) => /^[\w-]/.test(id)), (id) => /^[\w-]+/.exec(id)![0]);
  const marks = new Set([...byFirst].flatMap(([first, some]) => some.map((id) => id[first.length]!)));
  const starts = marks.size ? new RegExp(`(?<![\\w-])[\\w-]+(?=[${[...marks].map((c) => RegExp.escape(c)).join("")}])`, "g") : undefined;
  const alone = odd.filter((id) => !/^[\w-]/.test(id)).map((id) => [id, new RegExp(`(?<![\\w-])${RegExp.escape(id)}(?![\\w-])`)] as const);
  const oddIn = (text: string): string[] => {
    if (!odd.length) return [];
    const found = new Set(alone.filter(([, it]) => it.test(text)).map(([id]) => id));
    if (starts) for (const m of text.matchAll(starts)) for (const id of byFirst.get(m[0]) ?? []) if (text.startsWith(id, m.index) && !/[\w-]/.test(text[m.index + id.length] ?? "")) found.add(id);
    return found.size > 1 ? [...found].sort((a, b) => place.get(a)! - place.get(b)!) : [...found];
  };
  // Every word of every text was 20 ms of 6,300 items: only what is written as an id is, is looked at, unless many ids are written in ways of their own (NS-1070).
  const own = all.filter((id) => /^[\w-]+$/.test(id) && !/^[A-Z][A-Z0-9]*-\d+$/.test(id));
  const word = own.length > 200 ? /[\w-]+/g : new RegExp(`(?<![\\w-])(?:${["[A-Z][A-Z0-9]*-\\d+", ...own].join("|")})(?![\\w-])`, "g");
  return ({ id, what }) => [...new Set([...(what.match(word) ?? []).filter((w) => ids.has(w)), ...oddIn(what)])].filter((w) => w !== id).join(" ");
}

/** The paths git has, what is staged of each plain file that is as staged, and whether a path is there to read. One `ls-files` and the status already asked
 * say it for nearly all, so only what they cannot vouch for is asked of the disk: asking about every file took 45 ms of a brief (NS-775). Those are what the
 * status names, links, and what git was told not to look at (skip-worktree, assume-unchanged: a tag other than H). */
function tracked(root: string) {
  const listed = indexZ(root);
  const status = statusZ(root);
  const changed = new Set((status ?? "").split("\0").flatMap((f) => [f, f.slice(3)]));
  const plain = listed.filter(([path, l]) => l.slice(2, 5) === "100" && !changed.has(path));
  const staged = new Map(plain.map(([path, l]) => [path, l.split(" ", 3)[2]!]));
  const sure = new Set(status === null ? [] : plain.filter(([, l]) => l[0] === "H").map(([path]) => path));
  return { paths: listed.map(([path]) => path), staged, status, there: (path: string) => sure.has(path) || existsSync(join(root, path)) };
}

/** Counts a file's lines once for each content git has of it, whichever lane it is in; a file that differs from what is staged, and a link, are read each time (NS-727). */
function lineCounter(root: string, { staged, status }: ReturnType<typeof tracked>) {
  const kept = status === null ? undefined : lineCounts(root);
  const of = (path: string): number => {
    const blob = kept && staged.get(path);
    const known = blob && kept.known.get(blob);
    if (typeof known === "number") return known;
    const text = readFileSync(join(root, path));
    let lines = 0;
    for (let at = text.indexOf(10); at >= 0; at = text.indexOf(10, at + 1)) lines++;
    if (blob) kept.found.set(blob, lines);
    return lines;
  };
  return { of, keep: () => kept?.keep() };
}

/** What a read that may not start a provider sees: each one's accepted result, else its last run, which nothing has accepted yet (NS-739); and at which revision. */
async function accepted(root: string, config: RunContext["config"]) {
  const register = await readRegister(root, config.register);
  const { atlas, providers, stale, provisional } = await readAtlas(root, config, register.items);
  // One that has a result does not speak for one that has none (NS-770).
  const without = Object.keys(config.provider ?? {}).filter((n) => config.provider![n]!.command && !providers.some((p) => p.provider === n));
  return { register, atlas, providers, says: [...providers.map((p) => ({ missing: false, says: `provider ${p.provider}: ${provisional.includes(p.provider) ? "provisional, from its last run" : "as accepted"} at ${p.revision}` })), ...(providers.length ? without.map((n) => `provider ${n} has no accepted result yet: hs verify runs it`) : stale ? [stale] : []).map((says) => ({ missing: true, says }))] };
}

/** The records of what each spec read, and each judged against the files as they are. Nothing is run. `lookup` takes the look from here (NS-1043). */
async function judgedNow(root: string) {
  counted("specs judged");
  const record = recordedReads(root);
  const world = await worldOf(root, record.store, undefined, true);
  return { record, world, judged: known(root, undefined, [], record.store, world).specs };
}

/** Each proof's own holds, held_by and fault (NS-1017): of a declared claim as hs pins judges it, of a provided one as its provider last said of the claim. Nothing is run. */
async function holdingOf(root: string, atlas: Atlas, providers: ProviderResult[], revision: string) {
  const declared = await checkAtlasProofs(root, atlas, revision);
  const provided = new Map(providers.flatMap((p) => p.pins).map((r) => [`${r.capability}\0${r.name}`, r]));
  return (given: number, capability: string, id: string, spec: string, test: string): [number | null, string | null, string | null] => {
    if (given) {
      const r = provided.get(`${capability}\0${id}`);
      return r ? [r.holds ? 1 : 0, r.holds ? "provider" : null, r.holds ? null : (r.detail[0] ?? null)] : [null, null, null];
    }
    const r = declared.get(proofKey(capability, id, spec, test));
    return !r ? [null, null, null] : r.fault === undefined ? [1, r.ran ? "run" : "name", null] : [0, null, r.fault];
  };
}

export interface Current { fill(db: Database): void; coverage: Coverage[]; readonly notes: string[] }

/** The current tables these questions read: `fill` makes them on its connection, `coverage` (`notes`, in words alone) says what they cannot show. */
export const current = (context: RunContext, ...questions: string[]): Promise<Current> => currentOf(context, questions, questions.flatMap((q) => relationsOf(q).now));

/** Each place in a text that holds `word`, with the letter on either side of it, which says whether it stands there as a word of its own. */
function around(text: string, word: string): string {
  const out: string[] = [];
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) out.push(text.slice(Math.max(0, at - 1), at + word.length + 1));
  return out.join("\n");
}

/** What a question is about: the words of an item, or these, or what names this path. */
export type About = { item: string } | { words: string[] } | { path: string };

const nameWords = (path: string) => termsOf(path.split("/").slice(-2).join(" "));
/** The words of each file's name and folder. Once in a command: they are cut while git is still walking the files (NS-1022). */
export const wordsOfFiles = (root: string): Promise<Map<string, string[]>> =>
  memoized(root, "words of files", async () => (await prefetch(root, indexJob), new Map(indexZ(root).map(([path]) => [path, nameWords(path)]))));

/** A question without its texts and comments: 'names' in quotes is a label, and asks for no column of that name (NS-1022). */
export const namesOnly = (sql: string) => sql.replace(/"[^"]*"|'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : " "));

/** One reading of what is so now: the rows of each table wanted and what they cannot show, filled by one method for each source. */
class Reading {
  readonly rows: Record<Name, unknown[][]>;
  readonly coverage: Coverage[] = [];
  private readonly root: string;
  private readonly config: RunContext["config"];
  private readonly ctx: RunContext;
  private readonly sql: string;
  // With each word go how many things of its kind have it and how many have any, which say how rare it is (NS-775).
  private readonly kinds = new Map<string, { things: Set<string>; having: Map<string, number>; said: [id: string, words: string[]][] }>();
  private asked: Set<string> | undefined;
  record: ReturnType<typeof recordedReads> | undefined;
  private status: Promise<unknown> = Promise.resolve();
  private trees: Promise<unknown> = Promise.resolve();

  constructor(private readonly context: RunContext, questions: string[], private readonly wanted: Set<Name>, private readonly about?: About) {
    this.root = context.root;
    this.config = context.config;
    this.sql = questions.map(namesOnly).join("\n");
    this.rows = Object.fromEntries([...wanted].map((t) => [t, [] as unknown[][]])) as Record<Name, unknown[][]>;
    this.ctx = entering(context); // a command that said it only observes starts no provider here either
    this.asked = about && "words" in about ? new Set(about.words) : undefined;
    // git answers while the rest is read (NS-774): its status with the trunk's place, then what the two trees differ in.
    this.status = prefetch(this.root, { ...statusJob, ...(wanted.has("changed") ? trunkRefJob(trunkOf(this.root, this.config.land?.trunk)) : {}) });
    if (wanted.has("changed")) this.trees = this.status.then(() => askOfChange(this.root, trunkTip(this.root, this.config.land?.trunk)));
  }

  private say(of: string, says: string, missing = true): void {
    this.coverage.push({ scope: "checkout", of, missing, says });
  }

  /** Whether the question can see this column: what is dear to read is read only then. A star sees them all, and so does a natural join. A name that is no column would leave one empty unseen. */
  private seen(column: string): boolean {
    if (!Object.values(CURRENT).some((columns) => columns.split(/\W+/).includes(column))) throw new Error(`no table has a column ${column}`);
    return new RegExp(`\\b${column}\\b|\\bnatural\\b|(?:select|distinct|,|\\.)\\s*\\*`, "i").test(this.sql);
  }

  private found(kind: string, id: string, text: string | string[]): void {
    if (!this.rows.term) return;
    const k = this.kinds.get(kind) ?? { things: new Set<string>(), having: new Map<string, number>(), said: [] };
    this.kinds.set(kind, k);
    const words = typeof text === "string" ? termsOf(text) : text;
    if (words.length) k.things.add(id);
    if (this.about && "item" in this.about && kind === "item" && id === this.about.item) this.asked = new Set(words);
    k.said.push([id, words]);
    for (const t of words) k.having.set(t, (k.having.get(t) ?? 0) + 1);
  }

  /** What the providers say now. Where one fails here, what a read shows of them all stands in, beside why (NS-1082): a tree not set up yet had "no rows". */
  private async collected() {
    const f = await factsOf(this.ctx);
    const says = f.providers.flatMap((p) => p.faults.slice(0, 1).map((says) => ({ missing: true, says })));
    const kept = f.providers.some((p) => p.faults.length && !p.items) ? await accepted(this.root, this.config) : undefined;
    return kept?.providers.length ? { ...kept, says: [...says, ...kept.says] } : { ...f, says };
  }

  /** The register and the atlas, and the rows of the work items. */
  private async work() {
    const { register, atlas, providers, says } = observing(this.ctx) ? await accepted(this.root, this.config) : await this.collected();
    for (const s of says) this.say("provider", s.says, s.missing);
    // A file of the register that was committed and is gone, or cannot be read: what is counted leaves its items out.
    for (const p of register.partial) this.say("register", `${p.source} is ${p.why}, so its items are not here: ${p.restore}`);
    const place = placer(atlas, this.config.atlas?.aliases);
    const view = viewOf(this.config);
    const component = new Map<string, string[]>();
    // Every path each item names is looked for, a quarter of what a question about pins cost (NS-974).
    const parts = this.rows.item && this.seen("components") ? componentsOf(this.config) : undefined;
    if (parts) for (const [m, here] of placeItems(register.items, parts).placed) for (const { item } of here) component.set(item.id, [...(component.get(item.id) ?? []), m]);
    const many = (i: (typeof register.items)[number], f: string) => valuesOf(i, f, view).join(" ") || null;
    const items = asReported(register.items);
    const naming = this.rows.item && this.seen("names") ? namesIn(register.items.map((i) => i.id)) : undefined;
    const [stream, facet, epics, tags] = ["stream", "facet", "epics", "tags"].map((c) => (this.rows.item && this.seen(c)) || null);
    if (this.rows.item) this.rows.item = items.map((i) => [i.id, i.pri, i.state, i.kind, place(i.capability)?.cap ?? i.capability, component.get(i.id)?.join(" "), stream && many(i, "stream"), facet && many(i, "facet"), epics && many(i, "epic"), tags && many(i, "tag"), i.needs.join(" "), i.initiative, i.owner, i.section, i.source, i.line, i.what, i.disposition, naming?.(i) ?? null]);
    return { register, atlas, providers };
  }

  /** The pins of the atlas, what proves an item, and each spec on record. */
  async facts(): Promise<void> {
    // Each spec on record is judged while git answers, which the facts below wait for (NS-780).
    // Judged once in a command: hs repo at-stake reads twice, for what must run and then for what that proves, and each look stats every file a spec read.
    const looked = this.wanted.has("spec") ? await memoized(this.root, JUDGED, () => judgedNow(this.root)) : undefined;
    this.record = looked?.record;
    const world = looked?.world;
    const judged = looked?.judged;
    const { register, atlas, providers } = await this.work();
    const pins: unknown[][] = [];
    // Whether each holds is read only when asked: it opens every proof file the atlas names (NS-764).
    const holding = this.rows.pin && (this.seen("holds") || this.seen("held_by") || this.seen("fault")) ? await this.status.then(() => holdingOf(this.root, atlas, providers, this.context.revision)) : undefined;
    const asks = this.rows.pin && this.seen("asks");
    for (const { cap, trail } of allCapabilities(atlas).values()) {
      this.rows.capability?.push([cap.id, cap.title, trail.map((n) => n.title).join(" / "), cap.status]);
      for (const [given, list] of [[0, cap.pins], [1, cap.provided]] as const) for (const p of list ?? []) for (const f of p.proofs) pins.push([cap.id, f.file, f.test, given, p.claim, p.id, asks ? asksOf(p.claim) : null, ...(holding?.(given, cap.id, p.id, f.file, f.test) ?? [null, null, null])]);
    }
    if (this.rows.pin) this.rows.pin = pins;
    if (this.wanted.has("term")) {
      for (const i of register.items) this.found("item", i.id, i.what);
      for (const [id, claim] of new Map(pins.map((p) => [p[5] as string, p[4] as string]))) this.found("pin", id, claim);
    }
    if (this.wanted.has("proves")) {
      const ids = new Set(register.items.map((i) => i.id));
      for (const [, spec, test, , claim, id] of pins as string[][]) {
        const named = new Set(`${claim} ${spec} ${test}`.split(/[^\w-]+/).filter((w) => w !== id && ids.has(w)));
        if (ids.has(id!)) this.rows.proves.push([id, id, spec, test, "id"]);
        for (const n of named) this.rows.proves.push([n, id, spec, test, "named"]);
      }
    }
    if (this.wanted.has("spec")) {
      const pinned = new Set(pins.map((p) => p[1] as string));
      const kept = this.record!;
      const on = new Set(judged!.map((s) => s.spec));
      const specs = [...judged!, ...known(this.root, [...pinned].filter((s) => !on.has(s)), [], kept.store, world).specs].sort((a, b) => (a.spec < b.spec ? -1 : 1));
      this.rows.spec.push(...specs.map((s) => [s.spec, s.state, s.why, kept.of(s.spec), s.last?.ended, s.last?.ms, s.last?.at]));
      const blind = [...pinned].filter((s) => kept.of(s) !== "whole").length;
      if (blind) this.say("proofs", `${blind} of ${pinned.size} pinned specs have no whole record of what they read, so a change can reach one unseen. To find those by import, and record them: hs check --changed`);
    }
  }

  async ratchets(): Promise<void> {
    if (observing(this.ctx) && this.config.provider) this.say("ratchets", "a provider's ratchets are not here: hs facts, asked by a person, reads them");
    // Read as last recorded: a question runs no measure. A provider's come with its facts.
    const all = [...(await measureRatchets(observed({ ...this.context, revision: this.context.revision, config: { ...this.config, provider: undefined } }))), ...(await providedRatchets(this.ctx))];
    this.rows.ratchet.push(...all.map((r) => [r.name, r.status, r.reading, r.baseline, r.compare, r.file ?? this.config.ratchet?.[r.name]?.baseline ?? this.config.ratchet?.[r.name]?.source, r.detail]));
  }

  async gadgets(): Promise<void> {
    const { boundaryRows, measureRows } = await import("./gadget-rows.ts");
    this.rows.measure?.push(...measureRows(this.context));
    const never = (this.rows.measure ?? []).filter((r) => r[1] === undefined).length;
    if (never) this.say("measure", `${never} measure${never === 1 ? " was" : "s were"} never read here: hs measure reads them`);
    this.rows.boundary?.push(...(await boundaryRows(this.context)));
  }

  /** Changed files, the import graph, what leads to what, and how long each spec takes. */
  async code(): Promise<void> {
    if (this.wanted.has("changed")) {
      await this.trees;
      const tip = trunkTip(this.root, this.config.land?.trunk);
      const base = leftAt(this.root, tip);
      const how = changesSince(this.root, base ?? "HEAD");
      const no = !base || tip === "HEAD" ? noBase(this.root, tip) : undefined;
      if (no) this.say("changed", `only what is not committed: ${no}`);
      this.rows.changed.push(...how);
    }
    if (this.wanted.has("import"))
      for (const [name, b] of Object.entries(this.config.boundary ?? {}) as [string, BoundaryConfig][])
        if (b.files?.length !== 0) for (const e of await importGraph(this.root, b)) this.rows.import.push([e.from, e.to, e.a, e.b, name]);
    if (this.wanted.has("leads")) {
      const { leadsOf, unfollowed } = await import("./leads.ts");
      this.rows.leads.push(...(await leadsOf(this.root)).map((l) => [l.from, l.to, l.how]));
      const blind = (this.rows.changed ?? []).map(([path]) => path as string).filter(unfollowed);
      if (blind.length) this.say("imports", `${blind.length} changed file${blind.length === 1 ? " is" : "s are"} in a language whose imports hs does not read: ${blind.slice(0, 3).join(" ")}${blind.length > 3 ? " …" : ""}`);
    }
    if (this.wanted.has("spec_time")) {
      const { keptTimes } = await import("./lint.ts");
      const { seconds, problem } = await keptTimes(this.root, this.config.assess?.timings);
      if (problem) this.say("times", problem);
      const lanes = Object.entries(this.config.assess?.lanes ?? {}).map(([g, lane]) => ({ glob: new Bun.Glob(g), lane: String(lane).trim() }));
      const laneOf = (file: string) => lanes.find((l) => l.glob.match(file))?.lane.replace(/^local$/, "") || null;
      for (const [file, s] of seconds) this.rows.spec_time.push([file, Math.round(s * 1000), laneOf(file)]);
      if (lanes.length) for (const [file] of indexZ(this.root)) if (!seconds.has(file) && laneOf(file)) this.rows.spec_time.push([file, null, laneOf(file)]);
    }
  }

  /** What one reader each answers for: held numbers, stores, journeys, notes, lanes, decisions, findings, questions, documents, leases and sprints. */
  async records(): Promise<void> {
    if (this.wanted.has("held")) {
      const { heldNumbers } = await import("./init.ts");
      for (const f of await heldNumbers(this.root, this.config)) this.rows.held.push(...f.held.map(([name, value]) => [f.path, name, value, f.gated ? 1 : 0]));
    }
    if (this.wanted.has("store")) {
      const { inventory } = await import("./state.ts");
      const { stores, undeclared } = inventory(this.root);
      this.rows.store.push(...stores.map((s) => [s.path, s.class, s.present ? 1 : 0, s.bytes, s.version, s.onDisk, s.newer ? 1 : 0, s.what]), ...undeclared.map((path) => [path, "other", 1, null, null, null, 0, null]));
    }
    if (this.wanted.has("journey")) this.rows.journey.push(...journeys(this.root, this.config).map((j) => [j.name, j.counted ? 1 : 0, j.runs, j.passes ? 1 : 0, j.score, j.tried]));
    this.rows.note?.push(...(this.wanted.has("note") ? await readNotes(this.root, this.config.register) : []).map((n) => [n.at, n.author, n.triaged, n.line, n.text]));
    if (this.wanted.has("lane")) {
      const states = new Map((await readRegister(this.root, this.config.register)).items.map((i) => [i.id, i.state as string]));
      this.rows.lane.push(...(await listLanes(this.root, { trunk: this.config.land?.trunk, uncounted: !["ahead", "behind", "done"].some((c) => this.seen(c)) })).map((l) => [l.id, l.item, l.item && states.get(l.item), l.branch, l.ahead, l.behind, l.done, l.created, l.kind, l.path]));
    }
    this.rows.decision?.push(...(this.wanted.has("decision") ? await readDecisions(this.root) : []).map((d) => [d.name, d.date, d.title, d.supersedes, d.path]));
    if (this.wanted.has("finding")) {
      const { lint } = await import("./lint.ts");
      const said = observing(this.ctx) ? await lint(this.root, this.config) : await lintFacts(this.ctx);
      this.rows.finding.push(...[...said.errors, ...said.warnings].map((f) => [f.level, f.rule, f.where, f.message]));
    }
    if (this.wanted.has("question") || this.wanted.has("doc") || this.wanted.has("term")) {
      const { questions, documentFacts } = await import("./decide.ts");
      const { items } = await readRegister(this.root, this.config.register);
      if (this.wanted.has("question")) this.rows.question.push(...(await questions(this.root, this.config.register ?? {}, items, await readNotes(this.root, this.config.register))).filter((q) => !q.idle).map((q) => [q.id, q.kind, q.question, q.where, q.age_days, q.holds.join(" ")]));
      const ids = new Set(items.map((i) => i.id));
      const whole = this.seen("text");
      // Of a question about one path a text is only where it holds that: SQLite took 21 ms to be handed all of an adopter's and look through them (NS-1089).
      const path = this.about && "path" in this.about ? this.about.path : undefined;
      for (const d of this.wanted.has("doc") || this.wanted.has("term") ? await documentFacts(this.root, this.config) : []) {
        this.found("document", d.path, d.title);
        if (!this.wanted.has("doc")) continue;
        this.rows.doc.push([d.path, d.title, d.date, d.proposed ? 1 : 0, d.names.filter((w) => ids.has(w)).join(" "), !whole ? null : path ? around(d.text, path) : d.text]);
      }
    }
    if (this.wanted.has("lease")) {
      const { readLeases, idsSeen } = await import("./leases.ts");
      const { all, live } = readLeases(this.root);
      const seen = new Map(await Promise.all([...new Set(all.map((l) => l.prefix))].map(async (p) => [p, [...(await idsSeen(this.root, this.config.register, p))]] as const)));
      this.rows.lease.push(...all.map((l) => [l.lane, l.prefix, l.from, l.to, seen.get(l.prefix)!.filter((n) => n >= l.from && n <= l.to).length, live.includes(l) ? 1 : 0, l.at]));
    }
    if (this.wanted.has("sprint")) this.rows.sprint.push(...readSprints(this.root, this.config).reverse().map((s) => [s.id, s.goal, s.start, s.end, s.closed, s.path]));
    if (this.wanted.has("sprint_item")) for (const s of readSprints(this.root, this.config)) for (const t of s.streams) this.rows.sprint_item.push(...t.ids.map((id) => [s.id, id, t.name, s.start, s.end, s.closed]));
  }

  /** The files git has, and the held numbers that moved since trunk. */
  async files(): Promise<void> {
    if (this.wanted.has("file") || this.wanted.has("term")) {
      const parts = this.wanted.has("file") && this.seen("component") ? componentsOf(this.config) : undefined;
      const words = this.wanted.has("term") ? await wordsOfFiles(this.root) : undefined;
      await prefetch(this.root, indexJob);
      if (this.wanted.has("file")) await this.status; // asked once: `tracked` reads what it found
      const listing = this.wanted.has("file") ? tracked(this.root) : undefined;
      const lines = listing && this.seen("lines") ? lineCounter(this.root, listing) : undefined;
      const pause = pauses();
      for (const path of listing?.paths ?? indexZ(this.root).map(([p]) => p)) {
        if (words) this.found("file", path, words.get(path) ?? nameWords(path));
        if (!this.wanted.has("file")) continue;
        const kind = kindOf(path);
        let counted: number | null = null;
        try {
          if (!listing!.there(path)) continue;
          // Only what is read by people and compilers is counted: a data file can be huge, and its lines say nothing.
          if (lines && kind !== "data") counted = lines.of(path), await pause();
        } catch {
          continue; // deleted here, or a link to nothing
        }
        // A test belongs with what it tests: atlas.test.ts is where atlas.ts is.
        this.rows.file.push([path, kind, parts && moduleOf(path.replace(/[._-](test|spec)(?=\.[^.]+$)/, ""), parts.modules), counted]);
      }
      lines?.keep();
    }
    if (this.wanted.has("moved")) {
      const base = leftAt(this.root, trunkTip(this.root, this.config.land?.trunk));
      const read = (text: () => string | undefined) => { try { return numbersIn(JSON.parse(text() ?? "")); } catch { return new Map<string, number>(); } };
      for (const file of base ? numberFiles(this.config) : []) {
        const was = read(() => gitRaw(this.root, "show", `${base}:${file}`));
        const now = read(() => readFileSync(join(this.root, file), "utf8"));
        for (const name of new Set([...was.keys(), ...now.keys()])) if (was.get(name) !== now.get(name)) this.rows.moved.push([file, name, was.get(name), now.get(name)]);
      }
    }
  }

  /** What waits for git, what the reading says first, and the terms: their rows need every thing counted. */
  async finish(): Promise<void> {
    await this.trees;
    this.coverage.unshift({ scope: "checkout", of: "worktree", missing: false, says: `current state: this checkout at ${this.context.revision.replace(/^(\w{9})\w+/, "$1")}` });
    // A question about a few words is given their rows alone: all of them are 250,000 on a large repository, and took a third of a brief (NS-781).
    if (this.rows.term && this.about && !("path" in this.about)) this.asked ??= new Set();
    if (this.rows.term) for (const [kind, { things, having, said }] of this.kinds) for (const [id, words] of said) {
      const its = this.asked ? words.filter((t) => this.asked!.has(t)) : [...words];
      if (!its.length) continue;
      // In the words' own order, so a sum over one thing's rows adds them the same way each time.
      its.sort();
      let sum = 0;
      for (const t of [...words].sort()) sum += Math.log(things.size / having.get(t)!) ** 2;
      for (const t of its) this.rows.term.push([kind, id, t, having.get(t), things.size, Math.sqrt(sum)]);
    }
  }
}

const TOGETHER = 32;
/** Makes the tables wanted on this connection, and the view of who read what. */
function fillTables(db: Database, wanted: Set<Name>, rows: Record<Name, unknown[][]>, reads: ReturnType<ReturnType<typeof recordedReads>["read"]> | undefined): void {
  db.transaction(() => {
    for (const t of wanted) {
      if (t === "reads") continue;
      db.run(`create temp table ${t} (${CURRENT[t]})`);
      // Several rows to a statement: half the time of one to each, where a large repository has 20,000 files (NS-1078).
      const one = `(${CURRENT[t].replace(/\w+/g, "?")})`;
      const width = CURRENT[t].split(",").length;
      const flat = (some: unknown[][]) => some.flatMap((r) => Array.from({ length: width }, (_, k) => r[k] ?? null)) as string[];
      const whole = rows[t].length - (rows[t].length % TOGETHER);
      const many = whole ? db.prepare(`insert into temp.${t} values ${Array(TOGETHER).fill(one).join()}`) : undefined;
      for (let i = 0; i < whole; i += TOGETHER) many!.run(...flat(rows[t].slice(i, i + TOGETHER)));
      const put = db.prepare(`insert into temp.${t} values ${one}`);
      for (const r of rows[t].slice(whole)) put.run(...flat([r]));
    }
    if (reads) {
      // A view over what is kept: who read a path is looked up, and the pairs are never written out.
      db.run("create temp table read_spec (id integer primary key, spec)");
      db.run("create temp table read_thing (how, path, specs)");
      const spec = db.prepare("insert into temp.read_spec values (?, ?)");
      reads.specs.forEach((s, id) => spec.run(id, s));
      const thing = db.prepare("insert into temp.read_thing values (?, ?, ?)");
      for (const [how, path, by] of reads.things) thing.run(how, path, JSON.stringify(by));
      db.run("create index temp.read_thing_path on read_thing (path)");
      db.run("create temp view reads as select s.spec, t.how, t.path from read_thing t, json_each(t.specs) j join read_spec s on s.id = j.value");
    }
    // Without its sizes SQLite joins the files in the wrong order: an index alone made hs context slower, and with them it is five times as fast (NS-727).
    if (wanted.has("file")) db.run("create index temp.file_at on file (path)"), db.run("analyze temp");
  })();
}

/** Of what these questions read, these tables alone: the others are there already, or are not needed yet. */
export async function currentOf(context: RunContext, questions: string[], tables: Name[], about?: About): Promise<Current> {
  const wanted = new Set(tables);
  if (!wanted.size) return { fill() {}, coverage: [], notes: [] };
  const reading = new Reading(context, questions, wanted, about);
  if (["item", "capability", "pin", "spec", "proves", "term"].some((t) => wanted.has(t as Name))) await reading.facts();
  if (wanted.has("ratchet")) await reading.ratchets();
  if (wanted.has("measure") || wanted.has("boundary")) await reading.gadgets();
  const reads = wanted.has("reads") ? (reading.record ?? recordedReads(context.root)).read() : undefined;
  await reading.code();
  await reading.records();
  await reading.files();
  await reading.finish();
  const { coverage, rows } = reading;
  return { coverage, notes: coverage.map((c) => c.says), fill: (db) => fillTables(db, wanted, rows, reads) };
}
