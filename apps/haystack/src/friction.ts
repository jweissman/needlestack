// Handoff friction (NS-122): every time a person has to nudge, re-brief,
// correct or rewrite an agent's work. It is counted from the notes, kept apart
// from the friction agents write down themselves, and broken down per agent
// and per task kind (the register kind of the item the agent was working on).
//
// A person records one with `hs note -m "Handoff (AGENT, ITEM): what I did"`;
// the parentheses may also name the agent's profile (agent:local) and the
// handoff kind outright (nudge, re-brief, correct, rewrite).

import type { Note } from "./notes.ts";

export const HANDOFF_KINDS = ["nudge", "re-brief", "correct", "rewrite"] as const;
export type HandoffKind = (typeof HANDOFF_KINDS)[number];

export interface Handoff {
  at: string;
  author: string;
  agent: string;
  item?: string;
  /** The item's register kind (requirement, defect…), or "unknown". */
  task: string;
  kind: HandoffKind;
  text: string;
}

export interface FrictionReport {
  handoffs: Handoff[];
  /** Notes that are not a person's handoff: friction agents (or people) hit in the tools. */
  agentFriction: number;
  byAgent: Record<string, number>;
  byTask: Record<string, number>;
  byKind: Record<HandoffKind, number>;
}

const HANDOFF = /^Handoff \(([^)]*)\):\s*(.*)$/i;
const ITEM = /^[A-Z][A-Z0-9]*-\d+$/;

/** The words a person uses decide the kind, heaviest first, unless the note names it. */
function kindOf(tags: string[], text: string): HandoffKind {
  const named = tags.find((t) => (HANDOFF_KINDS as readonly string[]).includes(t.toLowerCase()));
  if (named) return named.toLowerCase() as HandoffKind;
  const t = text.toLowerCase();
  if (/rewr[io]te|by hand/.test(t)) return "rewrite";
  if (/re-?brief|context|item text was not enough/.test(t)) return "re-brief";
  if (/nudge|\bcontinue\b/.test(t)) return "nudge";
  return "correct";
}

export function parseHandoff(note: Note, taskKinds: Record<string, string> = {}): Handoff | undefined {
  const m = HANDOFF.exec(note.text);
  if (!m) return undefined;
  const tags = m[1]!.split(",").map((t) => t.trim()).filter(Boolean);
  const item = tags.find((t) => ITEM.test(t));
  const agent = tags.find((t) => t !== item && !t.startsWith("agent:") && !(HANDOFF_KINDS as readonly string[]).includes(t.toLowerCase()))
    ?? tags.find((t) => t.startsWith("agent:"));
  if (!agent) return undefined;
  return { at: note.at, author: note.author, agent, item, task: (item && taskKinds[item]) || "unknown", kind: kindOf(tags, m[2]!), text: m[2]! };
}

export function frictionReport(notes: Note[], taskKinds: Record<string, string> = {}): FrictionReport {
  const handoffs: Handoff[] = [];
  let agentFriction = 0;
  for (const note of notes) {
    const h = parseHandoff(note, taskKinds);
    if (h) handoffs.push(h);
    else agentFriction++;
  }
  const count = <K extends string>(key: (h: Handoff) => K, into = {} as Record<K, number>) => {
    for (const h of handoffs) into[key(h)] = (into[key(h)] ?? 0) + 1;
    return into;
  };
  const byKind = count((h) => h.kind, Object.fromEntries(HANDOFF_KINDS.map((k) => [k, 0])) as Record<HandoffKind, number>);
  return { handoffs, agentFriction, byAgent: count((h) => h.agent), byTask: count((h) => h.task), byKind };
}

export function renderFriction(r: FrictionReport): string {
  const rows = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${k.padEnd(20)} ${n}`);
  return [
    `handoffs (a person stepped in): ${r.handoffs.length}`,
    "by agent:", ...rows(r.byAgent),
    "by task kind:", ...rows(r.byTask),
    "by handoff kind:", ...rows(r.byKind),
    `agent friction (other notes, counted apart): ${r.agentFriction}`,
  ].join("\n");
}
