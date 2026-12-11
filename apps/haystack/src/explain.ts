// hs register show ID explains itself (NS-214): the row as written, the item as read, and where it lands in each view.
// Every verdict hs gives can say why; this is the one for a register item. Read only: nothing here writes or runs.

import { existsSync, readFileSync } from "node:fs";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { allCapabilities, placer, type Atlas } from "./atlas.ts";
import { effectiveOf } from "./effective.ts";
import { baseFields } from "./epics.ts";
import { plan } from "./plan.ts";
import { punchlist } from "./punchlist.ts";
import { aliasOf, DEFECT_KINDS, parseRegister, stateWords, STATE_WORDS, type Item } from "./register.ts";
import { currentSprint, streamOf, streamsOf, viewOf } from "./sprint.ts";

export interface Explanation {
  /** The row as written: its text, where it is, and its raw cells by column. */
  row: { text?: string; source: string; line: number; section?: string; shape: string; cells: Record<string, string> };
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
function rowOf(root: string, item: Item): Explanation["row"] {
  const base = { source: item.source, line: item.line, section: item.section || undefined };
  const path = `${root}/${item.source}`;
  if (!existsSync(path)) return { ...base, shape: "unknown (the source is not a file here)", cells: {} };
  const text = readFileSync(path, "utf8");
  const row = parseRegister(text, item.source).find((r) => r.line === item.line && r.cells.id === item.id);
  const line = text.split("\n")[item.line - 1];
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
  const row = rowOf(root, item);
  const view = viewOf(config);
  const streams = streamsOf(config);
  const eff = effectiveOf(items).get(item.id)!;
  const sprint = currentSprint(root, config, o.now);

  const stream = streams.length
    ? (() => {
        const name = streamOf(streams, config.health)(item);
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
    const p = punchlist(items, { kinds, atlas: o.atlas }).find((x) => x.item.id === item.id);
    punch = p ? { listed: true, rank: p.rank, score: p.score, why: `severity ${p.severitySource} x impact ${p.impact} (${p.impactSource.join(", ")})` } : { listed: false, why: "not ranked" };
  }

  const pl = plan(items);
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
    if (e.where && view.epics?.(item).includes(name)) scopes.push({ kind: "epic", name, why: `where ${e.where}` });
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

const cut = (s: string, n = 100) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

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
    out.push("(--why for the whole explanation)");
    return out.join("\n");
  }
  out.push(`AS WRITTEN  ${e.row.source}:${e.row.line}${e.row.section ? ` (${e.row.section})` : ""} · a ${e.row.shape} row`);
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
  return out.join("\n");
}
