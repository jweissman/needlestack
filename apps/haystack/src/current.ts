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
import { factsOf, lintFacts, measureRatchets, providedRatchets, type RunContext } from "./execute.ts";
import { readAtlas } from "./facts.ts";
import { importGraph, moduleOf, type BoundaryConfig } from "./boundaries.ts";
import { gitRaw } from "./git.ts";
import { numberFiles, numbersIn } from "./item-history.ts";
import { indexJob, indexZ, memoized, prefetch, statusJob, statusZ } from "./gitmemo.ts";
import { trunkOf, trunkRefJob } from "./git-trunk.ts";
import { listLanes, trunkTip } from "./lanes.ts";
import { CURRENT, type Name } from "./fact-tables.ts";
import { entering, observed, observing } from "./observation.ts";
import { journeys } from "./cold.ts";
import { asksOf } from "./pin-syntax.ts";
import { stateIn } from "./effective.ts";
import { checkAtlasPins } from "./pins.ts";
import type { ProviderResult } from "./providers.ts";
import { known, worldOf, recordedReads } from "./proofs.ts";
import { readRegister } from "./register.ts";
import type { Coverage } from "./gold.ts";
import { kindOf } from "./source-reads.ts";
import { termsOf } from "./terms.ts";
import { lineCounts, relationsOf } from "./warehouse.ts";
import { readNotes } from "./notes.ts";
import { readDecisions } from "./decisions.ts";
import { readSprints, valuesOf, viewOf } from "./sprint.ts";

/** The repository's parts: [boundary.components], else the first boundary with edges, as `hs domains` chooses. */
export function componentsOf(config: RunContext["config"]): BoundaryConfig | undefined {
  const all = (config.boundary ?? {}) as Record<string, BoundaryConfig>;
  return all.components ?? all[pickBoundary(all)?.name ?? ""];
}

/** The other items an item's text names, each as a word of its own: NS-36 is not in NS-366. Read out of each text once: looking for every id in every text was 0.5 s of a brief (NS-788). */
function namesIn(all: string[]): (item: { id: string; what: string }) => string {
  const ids = new Set(all);
  // An id with a dot or a space in it is more than one word, and is looked for.
  const odd = all.filter((id) => !/^[\w-]+$/.test(id)).map((id) => [id, new RegExp(`(?<![\\w-])${RegExp.escape(id)}(?![\\w-])`)] as const);
  return ({ id, what }) => [...new Set([...(what.match(/[\w-]+/g) ?? []).filter((w) => ids.has(w)), ...odd.filter(([, found]) => found.test(what)).map(([o]) => o)])].filter((w) => w !== id).join(" ");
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

/** Each pin's holds, held_by and fault: a declared one as hs pins judges it, a provided one as its provider last said. Nothing is run. */
async function holdingOf(root: string, atlas: Atlas, providers: ProviderResult[], revision: string) {
  const declared = new Map((await checkAtlasPins(root, atlas, revision)).map((r) => [`${r.capability}\0${r.name}`, r]));
  const provided = new Map(providers.flatMap((p) => p.pins).map((r) => [`${r.capability}\0${r.name}`, r]));
  return (given: number, capability: string, id: string): [number | null, string | null, string | null] => {
    const r = (given ? provided : declared).get(`${capability}\0${id}`);
    if (!r) return [null, null, null];
    return [r.holds ? 1 : 0, !r.holds ? null : given ? "provider" : r.proof === "runner" ? "run" : "name", r.holds ? null : (r.detail[0] ?? null)];
  };
}

export interface Current { fill(db: Database): void; coverage: Coverage[]; readonly notes: string[] }

/** The current tables these questions read: `fill` makes them on its connection, `coverage` (`notes`, in words alone) says what they cannot show. */
export const current = (context: RunContext, ...questions: string[]): Promise<Current> => currentOf(context, questions, questions.flatMap((q) => relationsOf(q).now));

/** The words a question is about: those of an item, or these. */
export type About = { item: string } | { words: string[] };

/** Of what these questions read, these tables alone: the others are there already, or are not needed yet. */
export async function currentOf(context: RunContext, questions: string[], tables: Name[], about?: About): Promise<Current> {
  const sql = questions.join("\n");
  const wanted = new Set(tables);
  if (!wanted.size) return { fill() {}, coverage: [], notes: [] };
  const rows = Object.fromEntries([...wanted].map((t) => [t, [] as unknown[][]])) as Record<Name, unknown[][]>;
  const { root, config } = context;
  // git answers while the rest is read (NS-774): its status with the trunk's place, then what the two trees differ in.
  const diff = (tip: string) => ({ [`diff\0${tip}`]: { args: ["diff", "--name-status", "--no-renames", "-z", "--merge-base", tip, "HEAD"], parse: (o: string) => o } });
  const status = prefetch(root, { ...statusJob, ...(wanted.has("changed") ? trunkRefJob(trunkOf(root, config.land?.trunk)) : {}) });
  const trees = status.then(() => (wanted.has("changed") ? prefetch(root, diff(trunkTip(root, config.land?.trunk))) : undefined));
  const coverage: Coverage[] = [];
  const say = (of: string, says: string, missing = true) => coverage.push({ scope: "checkout", of, missing, says });
  let record: ReturnType<typeof recordedReads> | undefined;
  const ctx = entering(context); // a command that said it only observes starts no provider here either
  /** Whether the question can see this column: what is dear to read is read only then. A star sees them all. */
  const seen = (column: string) => new RegExp(`\\b${column}\\b|(?:select|distinct|,|\\.)\\s*\\*`, "i").test(sql);
  // With each word go how many things of its kind have it and how many have any, which say how rare it is (NS-775).
  const kinds = new Map<string, { things: Set<string>; having: Map<string, number>; said: [id: string, words: string[]][] }>();
  let asked = about && "words" in about ? new Set(about.words) : undefined;
  const found = (kind: string, id: string, text: string) => {
    if (!rows.term) return;
    const k = kinds.get(kind) ?? { things: new Set<string>(), having: new Map<string, number>(), said: [] };
    kinds.set(kind, k);
    // In the words' own order, so a sum over one thing's rows adds them the same way each time.
    const words = termsOf(text).sort();
    if (words.length) k.things.add(id);
    if (about && "item" in about && kind === "item" && id === about.item) asked = new Set(words);
    k.said.push([id, words]);
    for (const t of words) k.having.set(t, (k.having.get(t) ?? 0) + 1);
  };
  // Each spec on record is judged while git answers, which the facts below wait for (NS-780).
  if (wanted.has("spec")) record = recordedReads(root);
  const world = record && (await worldOf(root, record.store));
  const judged = record && known(root, undefined, [], record.store, world).specs;
  if (["item", "capability", "pin", "spec", "proves", "term"].some((t) => wanted.has(t as Name))) {
    const { register, atlas, providers, says } = observing(ctx) ? await accepted(root, config) : await factsOf(ctx).then((f) => ({ ...f, says: f.providers.flatMap((p) => p.faults.slice(0, 1).map((says) => ({ missing: true, says }))) }));
    for (const s of says) say("provider", s.says, s.missing);
    // A file of the register that was committed and is gone, or cannot be read: what is counted leaves its items out.
    for (const p of register.partial) say("register", `${p.source} is ${p.why}, so its items are not here: ${p.restore}`);
    const place = placer(atlas, config.atlas?.aliases);
    const view = viewOf(config);
    const component = new Map<string, string[]>();
    const parts = componentsOf(config);
    if (parts) for (const [m, here] of placeItems(register.items, parts).placed) for (const { item } of here) component.set(item.id, [...(component.get(item.id) ?? []), m]);
    const many = (i: (typeof register.items)[number], f: string) => valuesOf(i, f, view).join(" ") || null;
    const state = stateIn(register.items);
    const naming = rows.item && seen("names") ? namesIn(register.items.map((i) => i.id)) : undefined;
    if (rows.item) rows.item = register.items.map((i) => [i.id, i.pri, state(i), i.kind, place(i.capability)?.cap ?? i.capability, component.get(i.id)?.join(" "), many(i, "stream"), many(i, "facet"), many(i, "epic"), many(i, "tag"), i.needs.join(" "), i.initiative, i.owner, i.section, i.source, i.line, i.what, i.disposition, naming?.(i) ?? null]);
    const pins: unknown[][] = [];
    // Whether each holds is read only when asked: it opens every proof file the atlas names (NS-764).
    const holding = rows.pin && (seen("holds") || seen("held_by") || seen("fault")) ? await status.then(() => holdingOf(root, atlas, providers, context.revision)) : undefined;
    for (const { cap, trail } of allCapabilities(atlas).values()) {
      rows.capability?.push([cap.id, cap.title, trail.map((n) => n.title).join(" / "), cap.status]);
      for (const [given, list] of [[0, cap.pins], [1, cap.provided]] as const) for (const p of list ?? []) for (const f of p.proofs) pins.push([cap.id, f.file, f.test, given, p.claim, p.id, asksOf(p.claim), ...(holding?.(given, cap.id, p.id) ?? [null, null, null])]);
    }
    if (rows.pin) rows.pin = pins;
    if (wanted.has("term")) {
      for (const i of register.items) found("item", i.id, i.what);
      for (const [id, claim] of new Map(pins.map((p) => [p[5] as string, p[4] as string]))) found("pin", id, claim);
    }
    if (wanted.has("proves")) {
      const ids = new Set(register.items.map((i) => i.id));
      for (const [, spec, test, , claim, id] of pins as string[][]) {
        const named = new Set(`${claim} ${spec} ${test}`.split(/[^\w-]+/).filter((w) => w !== id && ids.has(w)));
        if (ids.has(id!)) rows.proves.push([id, id, spec, test, "id"]);
        for (const n of named) rows.proves.push([n, id, spec, test, "named"]);
      }
    }
    if (wanted.has("spec")) {
      const pinned = new Set(pins.map((p) => p[1] as string));
      const kept = record!;
      const on = new Set(judged!.map((s) => s.spec));
      const specs = [...judged!, ...known(root, [...pinned].filter((s) => !on.has(s)), [], kept.store, world).specs].sort((a, b) => (a.spec < b.spec ? -1 : 1));
      rows.spec.push(...specs.map((s) => [s.spec, s.state, s.why, kept.of(s.spec), s.last?.ended, s.last?.ms, s.last?.at]));
      const blind = [...pinned].filter((s) => kept.of(s) !== "whole").length;
      if (blind) say("proofs", `${blind} of ${pinned.size} pinned specs have no whole record of what they read, so a change can reach one unseen. To find those by import, and record them: hs check --changed`);
    }
  }
  if (wanted.has("ratchet")) {
    if (observing(ctx) && config.provider) say("ratchets", "a provider's ratchets are not here: hs facts, asked by a person, reads them");
    // Read as last recorded: a question runs no measure. A provider's come with its facts.
    const all = [...(await measureRatchets(observed({ ...context, revision: context.revision, config: { ...config, provider: undefined } }))), ...(await providedRatchets(ctx))];
    rows.ratchet.push(...all.map((r) => [r.name, r.status, r.reading, r.baseline, r.compare, r.file ?? config.ratchet?.[r.name]?.baseline ?? config.ratchet?.[r.name]?.source, r.detail]));
  }
  const reads = wanted.has("reads") ? (record ?? recordedReads(root)).read() : undefined;
  if (wanted.has("changed")) {
    // Two trees compared, then the one status this command has asked for: git walks the files once.
    const how = new Map<string, string>();
    await trees;
    const tip = trunkTip(root, config.land?.trunk);
    const words = (memoized(root, `diff\0${tip}`, () => gitRaw(root, ...diff(tip)[`diff\0${tip}`]!.args)) ?? "").split("\0");
    for (let i = 0; i + 1 < words.length; i += 2) how.set(words[i + 1]!, words[i]!);
    const fields = (statusZ(root) ?? "").split("\0").filter(Boolean);
    for (let i = 0; i < fields.length; i++) {
      const [code, path] = [fields[i]!.slice(0, 2), fields[i]!.slice(3)];
      if (/[RC]/.test(code) && fields[++i] && code.includes("R")) how.set(fields[i]!, "D");
      if (!how.has(path) || code.includes("D")) how.set(path, code.includes("D") ? "D" : /[?ARC]/.test(code) ? "A" : "M");
    }
    rows.changed.push(...how);
  }
  if (wanted.has("import"))
    for (const [name, b] of Object.entries(config.boundary ?? {}) as [string, BoundaryConfig][])
      if (b.files?.length !== 0) for (const e of await importGraph(root, b)) rows.import.push([e.from, e.to, e.a, e.b, name]);
  if (wanted.has("leads")) {
    const { leadsOf, unfollowed } = await import("./leads.ts");
    rows.leads.push(...(await leadsOf(root)).map((l) => [l.from, l.to, l.how]));
    const blind = (rows.changed ?? []).map(([path]) => path as string).filter(unfollowed);
    if (blind.length) say("imports", `${blind.length} changed file${blind.length === 1 ? " is" : "s are"} in a language whose imports hs does not read: ${blind.slice(0, 3).join(" ")}${blind.length > 3 ? " …" : ""}`);
  }
  if (wanted.has("spec_time") && config.assess) {
    const { readTimings } = await import("./lint.ts");
    const { seconds, problem } = config.assess.timings ? await readTimings(root, config.assess.timings) : { seconds: new Map<string, number>(), problem: undefined };
    if (problem) say("times", problem);
    const lanes = Object.entries(config.assess.lanes ?? {}).map(([g, lane]) => ({ glob: new Bun.Glob(g), lane: String(lane).trim() }));
    const laneOf = (file: string) => lanes.find((l) => l.glob.match(file))?.lane.replace(/^local$/, "") || null;
    for (const [file, s] of seconds) rows.spec_time.push([file, Math.round(s * 1000), laneOf(file)]);
    if (lanes.length) for (const [file] of indexZ(root)) if (!seconds.has(file) && laneOf(file)) rows.spec_time.push([file, null, laneOf(file)]);
  }
  if (wanted.has("held")) {
    const { heldNumbers } = await import("./init.ts");
    for (const f of await heldNumbers(root, config)) rows.held.push(...f.held.map(([name, value]) => [f.path, name, value, f.gated ? 1 : 0]));
  }
  if (wanted.has("store")) {
    const { inventory } = await import("./state.ts");
    const { stores, undeclared } = inventory(root);
    rows.store.push(...stores.map((s) => [s.path, s.class, s.present ? 1 : 0, s.bytes, s.version, s.onDisk, s.newer ? 1 : 0, s.what]), ...undeclared.map((path) => [path, "other", 1, null, null, null, 0, null]));
  }
  if (wanted.has("journey")) rows.journey.push(...journeys(root, config).map((j) => [j.name, j.counted ? 1 : 0, j.runs, j.passes ? 1 : 0, j.score, j.tried]));
  rows.note?.push(...(wanted.has("note") ? await readNotes(root, config.register) : []).map((n) => [n.at, n.author, n.triaged, n.line, n.text]));
  if (wanted.has("lane")) {
    const states = new Map((await readRegister(root, config.register)).items.map((i) => [i.id, i.state as string]));
    rows.lane.push(...(await listLanes(root, { trunk: config.land?.trunk, uncounted: !["ahead", "behind", "done"].some(seen) })).map((l) => [l.id, l.item, l.item && states.get(l.item), l.branch, l.ahead, l.behind, l.done, l.created, l.kind, l.path]));
  }
  rows.decision?.push(...(wanted.has("decision") ? await readDecisions(root) : []).map((d) => [d.name, d.date, d.title, d.supersedes, d.path]));
  if (wanted.has("finding")) {
    const { lint } = await import("./lint.ts");
    const said = observing(ctx) ? await lint(root, config) : await lintFacts(ctx);
    rows.finding.push(...[...said.errors, ...said.warnings].map((f) => [f.level, f.rule, f.where, f.message]));
  }
  if (wanted.has("question") || wanted.has("doc") || wanted.has("term")) {
    const { questions, documents, proposedLine, titleOf, dateIn } = await import("./decide.ts");
    const { items } = await readRegister(root, config.register);
    if (wanted.has("question")) rows.question.push(...(await questions(root, config.register ?? {}, items, await readNotes(root, config.register))).filter((q) => !q.idle).map((q) => [q.id, q.kind, q.question, q.where, q.age_days, q.holds.join(" ")]));
    const ids = new Set(items.map((i) => i.id));
    for (const d of wanted.has("doc") || wanted.has("term") ? await documents(root, config) : []) {
      found("document", d.path, titleOf(d.lines, d.path));
      if (!wanted.has("doc")) continue;
      const text = d.lines.join("\n");
      rows.doc.push([d.path, titleOf(d.lines, d.path), dateIn(d.path), proposedLine(d.lines) >= 0 ? 1 : 0, [...new Set(text.match(/[A-Za-z][\w]*-\d+/g) ?? [])].filter((w) => ids.has(w)).join(" "), text]);
    }
  }
  if (wanted.has("lease")) {
    const { readLeases, idsSeen } = await import("./leases.ts");
    const { all, live } = readLeases(root);
    const seen = new Map(await Promise.all([...new Set(all.map((l) => l.prefix))].map(async (p) => [p, [...(await idsSeen(root, config.register, p))]] as const)));
    rows.lease.push(...all.map((l) => [l.lane, l.prefix, l.from, l.to, seen.get(l.prefix)!.filter((n) => n >= l.from && n <= l.to).length, live.includes(l) ? 1 : 0, l.at]));
  }
  if (wanted.has("sprint_item")) for (const s of readSprints(root, config)) for (const t of s.streams) rows.sprint_item.push(...t.ids.map((id) => [s.id, id, t.name, s.start, s.end, s.closed]));
  if (wanted.has("file") || wanted.has("term")) {
    const parts = componentsOf(config);
    await prefetch(root, indexJob);
    if (wanted.has("file")) await status; // asked once: `tracked` reads what it found
    const listing = wanted.has("file") ? tracked(root) : undefined;
    const lines = listing && seen("lines") ? lineCounter(root, listing) : undefined;
    for (const path of listing?.paths ?? indexZ(root).map(([p]) => p)) {
      found("file", path, path.split("/").slice(-2).join(" "));
      if (!wanted.has("file")) continue;
      const kind = kindOf(path);
      let counted: number | null = null;
      try {
        if (!listing!.there(path)) continue;
        // Only what is read by people and compilers is counted: a data file can be huge, and its lines say nothing.
        if (lines && kind !== "data") counted = lines.of(path);
      } catch {
        continue; // deleted here, or a link to nothing
      }
      // A test belongs with what it tests: atlas.test.ts is where atlas.ts is.
      rows.file.push([path, kind, parts && moduleOf(path.replace(/[._-](test|spec)(?=\.[^.]+$)/, ""), parts.modules), counted]);
    }
    lines?.keep();
  }
  if (wanted.has("moved")) {
    const base = gitRaw(root, "merge-base", trunkTip(root, config.land?.trunk), "HEAD")?.trim();
    const read = (text: () => string | undefined) => { try { return numbersIn(JSON.parse(text() ?? "")); } catch { return new Map<string, number>(); } };
    for (const file of base ? numberFiles(config) : []) {
      const was = read(() => gitRaw(root, "show", `${base}:${file}`));
      const now = read(() => readFileSync(join(root, file), "utf8"));
      for (const name of new Set([...was.keys(), ...now.keys()])) if (was.get(name) !== now.get(name)) rows.moved.push([file, name, was.get(name), now.get(name)]);
    }
  }
  await trees;
  coverage.unshift({ scope: "checkout", of: "worktree", missing: false, says: `current state: this checkout at ${context.revision.replace(/^(\w{9})\w+/, "$1")}` });
  // A question about a few words is given their rows alone: all of them are 250,000 on a large repository, and took a third of a brief (NS-781).
  if (rows.term && about) asked ??= new Set();
  if (rows.term) for (const [kind, { things, having, said }] of kinds) for (const [id, words] of said) {
    const its = asked ? words.filter((t) => asked!.has(t)) : words;
    if (!its.length) continue;
    let sum = 0;
    for (const t of words) sum += Math.log(things.size / having.get(t)!) ** 2;
    for (const t of its) rows.term.push([kind, id, t, having.get(t), things.size, Math.sqrt(sum)]);
  }
  return {
    coverage,
    notes: coverage.map((c) => c.says),
    fill: (db) => db.transaction(() => {
      for (const t of wanted) {
        if (t === "reads") continue;
        db.run(`create temp table ${t} (${CURRENT[t]})`);
        const put = db.prepare(`insert into temp.${t} values (${CURRENT[t].replace(/\w+/g, "?")})`);
        for (const r of rows[t]) put.run(...(r.map((v) => v ?? null) as string[]));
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
    })(),
  };
}
