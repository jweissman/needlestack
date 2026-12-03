// hs intake: what the pals proposed, read from the postbox outbox and applied within Haystack's own bounds.
//
// Pals never act (docs/decisions/2026-12-01-pals.md); they ask. Since 2026-12-02 they ask in a small closed
// vocabulary that Haystack reads (docs/decisions/2026-12-02-pals-propose.md):
//
//   READY: NS-123 — why       an open item looks ready for work: a nomination that lifts it in the plan
//   NOTE: text                friction or an observation: a raw note in the intake (docs/notes.md), for triage
//   LOOKALIKE: NS-1 NS-2 — why two items look like the same thing: a note for whoever grooms
//
// Anything else is words and stays words. Haystack checks every id against the register, never changes an item's
// state, and records nominations per clone (in .git/haystack), where they fade after a week. The pal's words are
// data: nothing in them is run or followed.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Postbox, type Post } from "../../../packages/postbox/src/postbox.ts";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { ledgerPath } from "./ledger.ts";
import { addNote } from "./notes.ts";
import { readRegister } from "./register.ts";

export const OUTBOX = "outbox";
export const KINDS = ["ready", "note", "lookalike"] as const;
export type Kind = (typeof KINDS)[number];

export type Proposal =
  | { kind: "ready"; id: string; why: string }
  | { kind: "note"; text: string }
  | { kind: "lookalike"; a: string; b: string; why: string };

const ID = /[A-Z][A-Z0-9]*-\d+/;
const DASH = /\s+(?:—|–|-{1,2}|:)\s+/;

/** The proposals in a pal's words: one per line, in the closed vocabulary; everything else is ignored. */
export function parseProposals(body: string): Proposal[] {
  const out: Proposal[] = [];
  // One hyphen in ids: models write NS‑203 with U+2011.
  for (const raw of body.replace(/(?<=[A-Z])[\u2010-\u2015\u2212](?=\d)/g, "-").split("\n")) {
    const line = raw.replace(/^[\s>*_`-]+|[*_`]+$/g, "").trim();
    const m = /^(READY|NOTE|LOOKALIKE|SUGGEST)\s*:\s*(.+)$/i.exec(line);
    if (!m) continue;
    const word = m[1]!.toUpperCase();
    const rest = m[2]!.trim();
    if (word === "NOTE" || word === "SUGGEST") out.push({ kind: "note", text: rest.slice(0, 400) });
    else if (word === "READY") {
      const id = new RegExp(`^(${ID.source})`).exec(rest)?.[1];
      if (id) out.push({ kind: "ready", id, why: rest.slice(id.length).replace(DASH, "").replace(/^[\s—–:-]+/, "").trim().slice(0, 240) });
    } else {
      const ids = rest.match(new RegExp(ID.source, "g")) ?? [];
      if (ids.length >= 2) out.push({ kind: "lookalike", a: ids[0]!, b: ids[1]!, why: rest.split(DASH).slice(1).join(" ").trim().slice(0, 240) });
    }
  }
  return out;
}

export interface Nomination {
  id: string;
  by: string;
  face?: string;
  why: string;
  at: string;
  post: string;
}

const stateDir = (root: string) => {
  const l = ledgerPath(root);
  return l ? dirname(l) : join(root, ".haystack-state");
};

/** Open nominations: from the last `days` days, newest first, one per pal and item. */
export function readNominations(root: string, now = new Date(), days = 7): Map<string, Nomination[]> {
  const file = join(stateDir(root), "nominations.ndjson");
  const out = new Map<string, Nomination[]>();
  if (!existsSync(file)) return out;
  const since = now.getTime() - days * 86_400_000;
  const all = readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Nomination).filter((n) => Date.parse(n.at) >= since).reverse();
  for (const n of all) {
    const list = out.get(n.id) ?? [];
    if (!list.some((x) => x.by === n.by)) list.push(n);
    out.set(n.id, list);
  }
  return out;
}

export interface IntakeResult {
  read: number;
  applied: { post: string; by: string; proposal: Proposal; effect: string }[];
  refused: { post: string; by: string; proposal: Proposal; why: string }[];
}

/** Reads the pals' outbox since last time and applies what Haystack accepts. A dry run unless `apply`. */
export async function intake(root: string, config: HaystackConfig, opts: { apply?: boolean; box?: Postbox; now?: Date } = {}): Promise<IntakeResult> {
  const now = opts.now ?? new Date();
  const box = opts.box ?? new Postbox();
  const accept = new Set<string>(config.pals?.intake ?? KINDS);
  const dir = stateDir(root);
  const cursorFile = join(dir, "intake.json");
  const cursor = existsSync(cursorFile) ? (JSON.parse(readFileSync(cursorFile, "utf8")) as { seen: string[] }) : { seen: [] };
  const seen = new Set(cursor.seen);
  const posts = box.posts({ board: OUTBOX, to: "haystack", limit: 500 }).filter((p) => !seen.has(p.id) && p.from.kind === "pal");
  const { items } = await readRegister(root, config.register);
  const byId = new Map(items.map((i) => [i.id, i]));
  const already = readNominations(root, now);
  const result: IntakeResult = { read: posts.length, applied: [], refused: [] };
  const nominations: Nomination[] = [];
  for (const p of posts) {
    const by = p.from.name;
    for (const proposal of parseProposals(p.body)) {
      const refuse = (why: string) => result.refused.push({ post: p.id, by, proposal, why });
      if (!accept.has(proposal.kind)) {
        refuse(`[pals] intake does not accept ${proposal.kind}`);
        continue;
      }
      if (proposal.kind === "ready") {
        const item = byId.get(proposal.id);
        if (!item) refuse(`no item ${proposal.id} in the register`);
        else if (item.state === "closed") refuse(`${proposal.id} is closed`);
        else if (item.state === "held") refuse(`${proposal.id} is held on purpose`);
        else if (item.kind === "initiative") refuse(`${proposal.id} is an initiative, not work`);
        else if ((already.get(proposal.id) ?? []).some((n) => n.by === by) || nominations.some((n) => n.id === proposal.id && n.by === by))
          refuse(`${by} already nominated ${proposal.id} this week`);
        else {
          nominations.push({ id: proposal.id, by, face: p.from.emoji, why: proposal.why, at: p.at, post: p.id });
          result.applied.push({ post: p.id, by, proposal, effect: `nominated ${proposal.id}: lifted in the plan for a week` });
        }
        continue;
      }
      const text =
        proposal.kind === "note"
          ? proposal.text
          : `${proposal.a} and ${proposal.b} look alike${proposal.why ? `: ${proposal.why}` : ""}`;
      if (proposal.kind === "lookalike" && (!byId.has(proposal.a) || !byId.has(proposal.b))) {
        refuse(`no item ${byId.has(proposal.a) ? proposal.b : proposal.a} in the register`);
        continue;
      }
      if (opts.apply) await addNote(root, config.register ?? {}, text, `${by} (pal)`, now);
      result.applied.push({ post: p.id, by, proposal, effect: `a note for triage: ${text.slice(0, 80)}` });
    }
    seen.add(p.id);
  }
  if (opts.apply) {
    mkdirSync(dir, { recursive: true });
    for (const n of nominations) appendFileSync(join(dir, "nominations.ndjson"), `${JSON.stringify(n)}\n`);
    writeFileSync(cursorFile, JSON.stringify({ seen: [...seen].slice(-2000) }));
    // Each pal hears back, in its own mailbox: what was taken, and what was not and why.
    const byPal = new Map<string, string[]>();
    for (const a of result.applied) byPal.set(a.by, [...(byPal.get(a.by) ?? []), `✓ ${a.effect}`]);
    for (const r of result.refused) byPal.set(r.by, [...(byPal.get(r.by) ?? []), `✗ ${describe(r.proposal)}: ${r.why}`]);
    for (const [pal, lines] of byPal) box.post({ from: { name: "haystack", emoji: "🌾", kind: "tool" }, board: "letters", to: pal, body: lines.join("\n") });
  }
  return result;
}

export function describe(p: Proposal): string {
  return p.kind === "ready" ? `READY ${p.id}` : p.kind === "note" ? `NOTE "${p.text.slice(0, 60)}"` : `LOOKALIKE ${p.a} ${p.b}`;
}

export function renderIntake(r: IntakeResult, applied: boolean): string {
  const out = [`INTAKE  ${r.read} new post${r.read === 1 ? "" : "s"} from the pals · ${r.applied.length} taken · ${r.refused.length} not${applied ? "" : "  (dry run: --apply takes them)"}`];
  for (const a of r.applied) out.push(`  ✓ ${a.by.padEnd(16)} ${describe(a.proposal).padEnd(28)} ${a.effect}`);
  for (const x of r.refused) out.push(`  ✗ ${x.by.padEnd(16)} ${describe(x.proposal).padEnd(28)} ${x.why}`);
  return out.join("\n");
}

export type { Post };
