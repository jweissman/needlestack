// hs register show ID explains itself (NS-214): the row as written, the item as read, and where it lands in each view.
// Every verdict hs gives can say why; this is the one for a register item. Read only: nothing here writes or runs.

import { existsSync, readFileSync } from "node:fs";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { allCapabilities, placer, type Atlas } from "./atlas.ts";
import { idOf, snap } from "./gitmemo.ts";
import { readings } from "./measure.ts";
import { allPins, checkAtlasPins, runName } from "./pins.ts";
import { effectiveOf, reportedAs } from "./effective.ts";
import { plan } from "./plan.ts";
import { punchlist } from "./punchlist.ts";
import { aliasOf, parseRegister } from "./register-parse.ts";
import { DEFECT_KINDS } from "./register-item.ts";
import { providerRows, type Item } from "./register.ts";
import { stateWords, STATE_WORDS } from "./register-words.ts";
import { currentSprint, streamOf, streamsOf, viewOf } from "./sprint.ts";
import { whileSame } from "./stays.ts";

/** What would permit closing an item (NS-377): the pins and tests that name it, and whether each last passed. */
export interface Proofs {
  list: { kind: "pin" | "test"; name: string; claim?: string; via: string; passes: boolean | null; says: string }[];
  /** True when at least one passes on a recorded run. */
  proven: boolean;
  /** One line when the evidence only partly covers the item, or none covers it. */
  remainder?: string;
}

export interface Explanation {
  proof?: Proofs;
  /** The row as written: its text, where it is, and its raw cells by column. */
  row: { text?: string; source: string; line: number; /** Where a person can open it. A provider's item has a place only where the provider names one: its line is a count (NS-820). */ at: string; section?: string; shape: string; cells: Record<string, string> };
  /** The item as read: each field, its value, and how it was read from the row. */
  read: { field: string; value: string; how: string }[];
  /** Where the item lands in each view. */
  lands: {
    stream: { name: string; why: string };
    sprint: { id: string; in: boolean; stream?: string } | null;
    board: { column: string; why: string };
    punchlist: { listed: boolean; rank?: number; score?: number; why: string };
    plan: { where: string; reasons?: string[] };
    capability: { name: string; place?: string; pins: { claim: string; proofs: string[] }[]; why: string } | null;
    scopes: { kind: "epic" | "initiative" | "mission"; name: string; why: string }[];
  };
}

/** The row the item was read from: its text, its shape and its cells, or what is known when the source cannot be read. */
async function rowOf(root: string, item: Item): Promise<Explanation["row"]> {
  const base = { source: item.source, line: item.line, at: `${item.source}:${item.line}`, section: item.section || undefined };
  if (item.source.startsWith("provider:")) {
    const row = (await providerRows(root, item.source))?.find((r) => r.cells.id === item.id);
    return { ...base, at: row?.at ?? item.source.replace(":", " "), shape: "provider's", cells: row?.cells ?? {} };
  }
  const path = `${root}/${item.source}`;
  if (!existsSync(path)) return { ...base, shape: "unknown (the source is not a file here)", cells: {} };
  const { lines, rows } = snap(root, `rows\0${item.source}`, () => {
    const text = readFileSync(path, "utf8");
    return { lines: text.split("\n"), rows: Map.groupBy(parseRegister(text, item.source), (r) => r.line) };
  });
  const row = rows.get(item.line)?.find((r) => r.cells.id === item.id);
  const line = lines[item.line - 1];
  return { ...base, ...(line !== undefined && row?.shape !== "frontmatter" ? { text: line.trim() } : {}), shape: row?.shape ?? "table", cells: row?.cells ?? {} };
}

/** How each field was read: the column it came from and the word it said, and the mapping where there was one. */
function readOf(item: Item, cells: Record<string, string>, config: HaystackConfig): Explanation["read"] {
  const column = (field: string) => Object.keys(cells).find((c) => aliasOf(c) === field);
  const from = (field: string) => {
    const c = column(field);
    return c ? `column "${c}": "${cells[c]}"` : "";
  };
  const out: Explanation["read"] = [];
  const add = (field: string, value: string | undefined, how: string) => value !== undefined && value !== "" && out.push({ field, value, how });
  // The state: the word the row said, and which list of words reads it as a state.
  const said = item.said ?? item.state;
  const word = said.toLowerCase();
  const own = (stateWords(config.register)[item.state] ?? []).includes(word) && !(STATE_WORDS[item.state] ?? []).includes(word);
  const mapped = item.said ? `${from("state") || `said "${item.said}"`} is a ${own ? "[register] states" : "built-in"} word for ${item.state}` : from("state") ? `${from("state")}, as is` : "no state column: read from the row's shape";
  add("state", item.state, mapped + (item.since ? `; dated ${item.since}` : "") + (item.disposition ? `; closed as ${item.disposition}` : ""));
  add("pri", item.pri, from("pri") || "no priority written");
  add("kind", item.kind, from("kind") || "no kind written: the register's default");
  add("capability", item.capability, from("capability"));
  add("owner", item.owner, from("owner"));
  add("initiative", item.initiative, from("initiative"));
  add("needs", item.needs.join(" "), from("needs"));
  add("severity", item.severity, from("severity"));
  add("impact", item.impact, from("impact"));
  return out;
}

export async function explain(o: { root: string; config: HaystackConfig; item: Item; items: Item[]; atlas?: Atlas; now?: Date }): Promise<Explanation> {
  const { root, config, item, items } = o;
  const row = await rowOf(root, item);
  const view = viewOf(config);
  const streams = streamsOf(config);
  const [effective, reported] = snap(root, `effective\0${idOf(items)}`, () => [effectiveOf(items), reportedAs(items)] as const);
  const [eff, read] = [effective.get(item.id)!, reported(item)];
  const sprint = snap(root, `sprint\0${o.now?.getTime() ?? ""}`, () => currentSprint(root, config, o.now));

  const stream = streams.length
    ? (() => {
        const name = streamOf(streams, config.health)(read);
        const s = streams.find((x) => x.name === name);
        return { name, why: s ? `the first stream whose where picks it: ${s.where}` : "no stream's where picks it" };
      })()
    : { name: "unsorted", why: "no [stream.*] is configured" };

  const inSprint = sprint?.streams.find((s) => s.ids.includes(item.id));
  const heldWhy = eff.heldWhy;
  const column = item.kind === "initiative" ? "none (initiatives are not cards)" : eff.state;

  // The punchlist ranks only defect kinds that are open and not held.
  const kinds = config.punchlist?.kinds ?? DEFECT_KINDS;
  let punch: Explanation["lands"]["punchlist"];
  if (!kinds.includes(item.kind)) punch = { listed: false, why: `kind ${item.kind} is not listed (the punchlist ranks ${kinds.join(", ")})` };
  else if (item.state === "closed") punch = { listed: false, why: "closed" };
  else if (eff.state === "held") punch = { listed: false, why: heldWhy ?? "held" };
  else {
    const p = snap(root, `punchlist\0${idOf(items)}\0${o.atlas ? idOf(o.atlas) : ""}`, () => punchlist(items, { kinds, atlas: o.atlas })).find((x) => x.item.id === item.id);
    punch = p ? { listed: true, rank: p.rank, score: p.score, why: `severity ${p.severitySource} x impact ${p.impact} (${p.impactSource.join(", ")})` } : { listed: false, why: "not ranked" };
  }

  const pl = snap(root, `plan\0${idOf(items)}`, () => plan(items));
  const next = pl.next.findIndex((c) => c.item.id === item.id);
  const planned: Explanation["lands"]["plan"] =
    item.state === "closed" ? { where: "closed" }
    : next >= 0 ? { where: `next best, ${next + 1} of ${pl.next.length}`, reasons: pl.next[next]!.reasons }
    : pl.blocked.find((b) => b.item.id === item.id) ? { where: `blocked on ${pl.blocked.find((b) => b.item.id === item.id)!.on.join(", ")}` }
    : pl.held.some((h) => h.id === item.id) ? { where: "held", reasons: heldWhy ? [heldWhy] : undefined }
    : pl.inProgress.some((p) => p.item.id === item.id) ? { where: "in progress" }
    : item.kind === "initiative" ? { where: "an initiative (the frame, not work)" }
    : { where: "not offered" };

  let capability: Explanation["lands"]["capability"] = null;
  if (item.capability) {
    const caps = o.atlas ? allCapabilities(o.atlas) : new Map();
    const place = o.atlas ? placer(o.atlas, config.atlas?.aliases)(item.capability) : undefined;
    const entry = place?.cap ? caps.get(place.cap) : undefined;
    const pins = [...(entry?.cap.pins ?? []), ...(entry?.cap.provided ?? [])].map((p: { claim: string; proofs: { file: string; test: string }[] }) => ({ claim: p.claim, proofs: p.proofs.map((x) => `${x.file} › ${x.test}`) }));
    capability = {
      name: item.capability,
      ...(entry ? { place: entry.trail.map((n: { path: string; title: string }) => `${n.path} ${n.title}`).join(" › ") } : {}),
      pins,
      why: entry ? "a capability in the atlas" : place?.node ? `names an atlas node (${place.node}), not a leaf capability` : "not in the atlas (an unmapped capability)",
    };
  }

  const scopes: Explanation["lands"]["scopes"] = [];
  for (const [name, e] of Object.entries(config.epic ?? {}))
    if (e.where && view.epics?.(read).includes(name)) scopes.push({ kind: "epic", name, why: `where ${e.where}` });
  if (item.initiative) scopes.push({ kind: "initiative", name: item.initiative, why: `its initiative column says ${item.initiative}` });
  try {
    const { activeRow, readBrief } = await import("./missions.ts");
    const { missionsOf } = await import("./mission-register.ts");
    const m = missionsOf(config);
    if (m) {
      const active = await activeRow(root, m);
      const { brief } = await readBrief(root, m, active);
      if (brief.scope) {
        const { whereOf } = await import("./sprint.ts");
        if (whereOf(brief.scope, view)(item)) scopes.push({ kind: "mission", name: active.id, why: `scope ${brief.scope}` });
      }
    }
  } catch {
    // No mission configured or active, or its brief cannot be read: no mission scope to say.
  }

  return {
    row,
    read: readOf(item, row.cells, config),
    lands: {
      stream,
      sprint: sprint ? { id: sprint.id, in: !!inSprint, ...(inSprint ? { stream: inSprint.name } : {}) } : null,
      board: { column, why: eff.state !== item.state ? (heldWhy ?? "") : "its state" },
      punchlist: punch,
      plan: planned,
      capability,
      scopes,
    },
  };
}

/**
 * The pins that would prove an item: those under its capability, and any that name it in a trailing (ID); and the test
 * files hs already knows (pinned, or recorded in a run) that cite its id. Each says whether it passes from its last
 * recorded run, at whatever revision that was. Nothing is run and no git is started: no run says "not run".
 */
export async function proofOf(o: { root: string; item: Item; atlas?: Atlas; /** Every item's id: a provider's pin that has another's is about that one. */ ids?: Set<string> }): Promise<Proofs> {
  const { root, item, atlas } = o;
  const list: Proofs["list"] = [];
  const done = new Set<string>();
  const known = new Set<string>();
  // Recorded runs live in git's directory: found only when a pin could use them (NS-331: a plain read starts no git).
  let kept: Map<string, { holds: boolean; revision: string }> | undefined;
  const lastRuns = () => (kept ??= snap(root, "readings of pins", () => new Map(readings(root, { kind: "pin" }).flatMap((r) => (typeof r.holds === "boolean" ? [[r.name, { holds: r.holds, revision: r.revision }]] : [])))));
  const ran = (proofs: { file: string; test: string }[]) => {
    const got = proofs.map((p) => lastRuns().get(runName(p)));
    if (!got.length || got.some((g) => !g)) return null;
    return got.every((g) => g!.holds) ? { passes: true, at: got[0]!.revision } : { passes: false, at: got[0]!.revision };
  };
  if (atlas) {
    const all = allPins(atlas);
    const pins = new Map(all.filter((p) => !p.provided).map(({ pin }) => [pin.id, pin]));
    // A provider's pin is judged by its provider, and may have an item's own id: then it is about that item (NS-819).
    for (const { capability, pin } of all.filter((p) => p.provided)) {
      const named = pin.id === item.id;
      if (!named && !(capability === item.capability && !o.ids?.has(pin.id))) continue;
      list.push({ kind: "pin", name: pin.id, claim: pin.claim, via: named ? "names this item" : `under capability ${item.capability}`, passes: pin.holds ?? null, says: pin.holds === undefined ? "its provider does not say" : `${pin.holds ? "holds" : "does not hold"}, as its provider says` });
      for (const p of pin.proofs) done.add(p.file);
    }
    for (const r of await checkAtlasPins(root, atlas, "")) {
      const pin = pins.get(r.name);
      const named = pin?.item === item.id;
      if (!named && !(item.capability && r.capability === item.capability && !pin?.item)) continue;
      const got = r.holds ? ran(pin?.proofs ?? []) : null;
      const passes = !r.holds ? false : got ? got.passes : null;
      const at = got?.at ? ` (at ${got.at.slice(0, 7)})` : "";
      const says = !r.holds ? `does not hold: ${r.detail[0] ?? "see hs pins"}` : got ? (got.passes ? `passes on its last run${at}` : `failed on its last run${at}`) : "declared and present, not run";
      list.push({ kind: "pin", name: r.name, claim: r.claim, via: named ? "names this item" : `under capability ${item.capability}`, passes, says });
      for (const p of pin?.proofs ?? []) done.add(p.file);
    }
    for (const { pin } of all) for (const x of pin.proofs) known.add(x.file);
  }
  // Test files hs already knows that cite the id (a whole-word match, so NS-37 does not find NS-377).
  const cites = new RegExp(`(?<![\\w-])${item.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
  for (const file of [...known].sort()) {
    if (done.has(file)) continue;
    const text = snap(root, `text\0${file}`, () => whileSame(`${root}/${file}`, [`${root}/${file}`], () => (existsSync(`${root}/${file}`) ? readFileSync(`${root}/${file}`, "utf8") : "")));
    if (!text.includes(item.id) || !cites.test(text)) continue;
    if (list.some((x) => x.kind === "test" && x.name === file)) continue;
    const mine = [...lastRuns()].filter(([n]) => n.startsWith(`${file} › `));
    const passes = mine.length ? mine.every(([, v]) => v.holds) : null;
    list.push({ kind: "test", name: file, via: "cites this item's id", passes, says: passes === null ? "not run" : passes ? "passes on its last run" : "failed on its last run" });
  }
  const proven = list.some((p) => p.passes === true);
  const named = list.some((p) => p.via === "names this item" || p.kind === "test");
  const remainder = !list.length ? undefined : !named ? "these pins sit under the capability and do not name this item; if they cover only part of it, the rest needs its own row" : undefined;
  return { list, proven, ...(remainder ? { remainder } : {}) };
}

/** The one line a closing says when nothing on record proves it. */
export const noProofLine = (id: string, closed = "closed") =>
  `${closed} ${id} with no proof on record: add "- pin: CLAIM → FILE › TEST (${id})" under its capability in the atlas, then run hs check ${id}`;

const cut = (s: string, n = 100) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** What proves an item, headed by what does not hold when something does not. */
export function proofSaid(p: Proofs, verbose = false): string[] {
  if (!p.list.length) return ["proof: no pin or test proves this yet"];
  const broken = p.list.filter((x) => x.passes === false).length;
  const head = broken ? `proof: ${broken} of ${p.list.length} does not hold` : p.proven ? "proof: passed when last run" : "proof: nothing passing on record";
  // What fails comes first: only three are shown.
  const lines = [...p.list].sort((a, b) => Number(b.passes === false) - Number(a.passes === false)).map((x) => `  ${x.kind} ${cut(x.claim ?? x.name, 60)} (${x.via}): ${x.says}`);
  return [head, ...(verbose ? lines : lines.slice(0, 3)), ...(!verbose && lines.length > 3 ? [`  … ${lines.length - 3} more`] : []), ...(p.remainder ? [`  note: ${p.remainder}`] : [])];
}

/** The short form: a few lines. verbose: the whole explanation. */
export function renderExplain(e: Explanation, verbose: boolean): string {
  const l = e.lands;
  const out: string[] = [];
  const lands = [
    `stream ${l.stream.name}`,
    l.sprint ? (l.sprint.in ? `in ${l.sprint.id}` : `not in ${l.sprint.id}`) : "no sprint running",
    `board ${l.board.column}`,
    l.punchlist.listed ? `punchlist #${l.punchlist.rank}` : "not on the punchlist",
    l.plan.where,
    ...(l.capability ? [l.capability.place ? `atlas ${l.capability.name} (${l.capability.pins.length} pins)` : `atlas: ${l.capability.name} is unmapped`] : []),
    ...l.scopes.map((s) => `${s.kind} ${s.name}`),
  ];
  if (!verbose) {
    const how = e.read.filter((r) => r.field === "state" && !r.how.endsWith("as is")).map((r) => `state ${r.value} (${r.how})`);
    out.push(`read: ${how.length ? how[0] : `state ${e.read.find((r) => r.field === "state")?.value ?? "?"}`}`);
    out.push(`lands: ${lands.join(" · ")}`);
    out.push(...(e.proof ? proofSaid(e.proof, verbose) : []));
    out.push("(--why for the whole explanation)");
    return out.join("\n");
  }
  out.push(`AS WRITTEN  ${e.row.at}${e.row.section ? ` (${e.row.section})` : ""} · a ${e.row.shape} row`);
  if (e.row.text) out.push(`  ${cut(e.row.text, 160)}`);
  for (const [c, v] of Object.entries(e.row.cells)) out.push(`  ${c.padEnd(12)} ${cut(v, 90)}`);
  out.push("AS READ");
  for (const r of e.read) out.push(`  ${r.field.padEnd(12)} ${cut(r.value, 40).padEnd(14)} ${r.how}`);
  out.push("LANDS");
  out.push(`  stream       ${l.stream.name}: ${l.stream.why}`);
  out.push(`  sprint       ${l.sprint ? (l.sprint.in ? `in ${l.sprint.id}, under ${l.sprint.stream}` : `not in ${l.sprint.id}`) : "no sprint is running"}`);
  out.push(`  board        ${l.board.column}${l.board.why && l.board.why !== "its state" ? `: ${l.board.why}` : ""}`);
  out.push(`  punchlist    ${l.punchlist.listed ? `#${l.punchlist.rank}, score ${l.punchlist.score}: ` : "not listed: "}${l.punchlist.why}`);
  out.push(`  plan         ${l.plan.where}${l.plan.reasons?.length ? `: ${l.plan.reasons.join("; ")}` : ""}`);
  if (l.capability) {
    out.push(`  atlas        ${l.capability.name}${l.capability.place ? ` at ${l.capability.place}` : ""}: ${l.capability.why}`);
    for (const p of l.capability.pins) out.push(`    pin        ${cut(p.claim, 70)} → ${cut(p.proofs.join("; ") || "(no proof yet)", 80)}`);
  }
  for (const s of l.scopes) out.push(`  scope        ${s.kind} ${s.name}: ${s.why}`);
  if (!l.scopes.length) out.push("  scope        no epic, initiative or mission selects it");
  out.push(...(e.proof ? proofSaid(e.proof, verbose) : []));
  return out.join("\n");
}
