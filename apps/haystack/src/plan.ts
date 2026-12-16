// Long-horizon context: initiatives, how work fits together, and what the
// next best thing is. Pure: register items + job state in, an explained plan
// out. The register stays the authority; this is a projection over it.

import { effectiveOf } from "./effective.ts";

export interface PlanItem {
  id: string;
  what: string;
  kind: string;
  state: string;
  pri: string;
  capability?: string;
  initiative?: string;
  needs: string[];
  owner?: string;
  source?: string;
  line?: number;
}

/** What needle knows about work on an item: jobs whose subject is the item. */
export interface ItemWork {
  job: number;
  status: string;
  awaitingReview: boolean;
}

export interface Candidate {
  item: PlanItem;
  score: number;
  reasons: string[];
  unblocks: string[];
  for: "agent" | "human";
}

export interface InitiativeView {
  id: string;
  what: string;
  state: string;
  pri: string;
  closed: number;
  total: number;
  inProgress: string[];
  ready: string[];
  blocked: { id: string; on: string[] }[];
  waitingOn: string[];
}

export interface Plan {
  initiatives: InitiativeView[];
  next: Candidate[];
  inProgress: { item: PlanItem; work: ItemWork }[];
  blocked: { item: PlanItem; on: string[] }[];
  /** Parked on purpose (state held, or in a held initiative): never offered, still listed. */
  held: PlanItem[];
  unassigned: string[];
}

const PRI: Record<string, number> = { P0: 100, P1: 60, P2: 30, P3: 10 };
const priWeight = (p: string) => PRI[p.toUpperCase()] ?? 20;
const isClosed = (i: PlanItem | undefined) => i?.state === "closed";

/** A pal's nomination (hs intake): the item looks ready to it, and why. Lifts the item; never changes its state. */
export interface PlanNomination {
  by: string;
  face?: string;
  why: string;
}

export function plan(items: PlanItem[], work: Map<string, ItemWork> = new Map(), nominations: Map<string, PlanNomination[]> = new Map(), sprint?: { id: string; ids: Set<string> }): Plan {
  const byId = new Map(items.map((i) => [i.id, i]));
  const initiatives = items.filter((i) => i.kind === "initiative");
  const tasks = items.filter((i) => i.kind !== "initiative");

  // An item waits on its own needs and on its initiative's needs (effective.ts); held is own or inherited.
  const eff = effectiveOf(items);
  const unmet = (i: PlanItem): string[] => eff.get(i.id)!.blockers.map((b) => b.id);

  // Who waits on whom, transitively, among open items.
  const dependents = new Map<string, Set<string>>();
  for (const t of tasks) {
    if (isClosed(t)) continue;
    for (const n of unmet(t)) dependents.set(n, (dependents.get(n) ?? new Set()).add(t.id));
  }
  const unblocks = (id: string): string[] => {
    // Depth-first, preorder, with an explicit stack: a long needs chain must not overflow the call stack.
    const out = new Set<string>();
    const stack: Iterator<string>[] = [(dependents.get(id) ?? []).values()];
    while (stack.length) {
      const n = stack[stack.length - 1]!.next();
      if (n.done) stack.pop();
      else if (!out.has(n.value)) {
        out.add(n.value);
        const more = dependents.get(n.value);
        if (more) stack.push(more.values());
      }
    }
    return [...out];
  };

  const busy = (id: string) => {
    const w = work.get(id);
    return !!w && (w.status === "queued" || w.status === "running" || w.awaitingReview);
  };

  const next: Candidate[] = [];
  const inProgress: Plan["inProgress"] = [];
  const blocked: Plan["blocked"] = [];
  const held: PlanItem[] = [];
  for (const t of tasks) {
    if (isClosed(t)) continue;
    const parent = t.initiative ? byId.get(t.initiative) : undefined;
    if (parent && isClosed(parent)) continue;
    if (eff.get(t.id)!.state === "held") {
      held.push(t);
      continue;
    }
    const w = work.get(t.id);
    if (busy(t.id)) {
      inProgress.push({ item: t, work: w! });
      continue;
    }
    const waiting = unmet(t);
    if (waiting.length) {
      blocked.push({ item: t, on: waiting });
      continue;
    }
    const reasons: string[] = [t.pri || "no priority"];
    // A failed, cancelled or rejected agent attempt goes to a person before any agent tries again.
    const lastAttempt = w && (w.status === "failed" || w.status === "cancelled" || w.status === "rejected") ? w : undefined;
    if (lastAttempt) reasons.push(`last agent attempt ${lastAttempt.status} (job ${lastAttempt.job}): review before retrying`);
    let score = priWeight(t.pri);
    if (parent) {
      score += priWeight(parent.pri) / 2;
      reasons.push(`${parent.id} ${parent.pri}${parent.state === "active" ? ", active" : ""}`);
      if (parent.state === "active") score += 15;
    }
    const opens = unblocks(t.id);
    if (opens.length) {
      score += opens.length * 8;
      reasons.push(`unblocks ${opens.length}: ${opens.slice(0, 4).join(" ")}${opens.length > 4 ? " …" : ""}`);
    }
    if (t.kind === "friction" || t.kind === "defect") {
      score += 5;
      reasons.push(t.kind);
    }
    if (t.state === "active") {
      score += 10;
      reasons.push("already active");
    }
    // A human decision that unblocks agents is worth more than its own priority says.
    if (t.owner === "human" && opens.some((o) => byId.get(o)?.owner === "agent")) {
      score += 10;
      reasons.push("decision unblocks agent work");
    }
    // The pals' nominations: each pal who thinks it is ready lifts it a little (at most two count), and says why.
    const noms = nominations.get(t.id) ?? [];
    if (noms.length) {
      score += 20 * Math.min(2, noms.length);
      reasons.push(`nominated by ${noms.map((n) => `${n.face ? `${n.face} ` : ""}${n.by}`).join(", ")}${noms[0]!.why ? `: ${noms[0]!.why}` : ""}`);
    }
    // The running sprint (hs sprint): what the team chose to finish now comes before what merely could be.
    if (sprint?.ids.has(t.id)) {
      score += 15;
      reasons.push(`in sprint ${sprint.id}`);
    }
    next.push({ item: t, score, reasons, unblocks: opens, for: t.owner === "agent" && !lastAttempt ? "agent" : "human" });
  }
  next.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id, undefined, { numeric: true }));

  // Group once by initiative, not once per initiative per list.
  const group = <T>(rows: T[], of: (r: T) => string | undefined): Map<string, T[]> => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = of(r);
      if (k !== undefined) (m.get(k) ?? m.set(k, []).get(k)!).push(r);
    }
    return m;
  };
  const membersOf = group(tasks, (t) => t.initiative);
  const progressOf = group(inProgress, (p) => p.item.initiative);
  const readyOf = group(next, (c) => c.item.initiative);
  const blockedOf = group(blocked, (b) => b.item.initiative);
  const views: InitiativeView[] = initiatives.map((ini) => {
    const members = membersOf.get(ini.id) ?? [];
    return {
      id: ini.id,
      what: ini.what,
      state: ini.state,
      pri: ini.pri,
      closed: members.filter(isClosed).length,
      total: members.length,
      inProgress: (progressOf.get(ini.id) ?? []).map((p) => p.item.id),
      ready: (readyOf.get(ini.id) ?? []).map((c) => c.item.id),
      blocked: (blockedOf.get(ini.id) ?? []).map((b) => ({ id: b.item.id, on: b.on })),
      waitingOn: ini.needs.filter((n) => !isClosed(byId.get(n))),
    };
  });
  views.sort((a, b) => priWeight(b.pri) - priWeight(a.pri) || a.id.localeCompare(b.id, undefined, { numeric: true }));

  return {
    initiatives: views,
    next,
    inProgress,
    blocked,
    held,
    unassigned: tasks.filter((t) => !t.initiative && !isClosed(t)).map((t) => t.id),
  };
}

/** The goal text an agent receives for a register item: the item, where it sits, pointers into the code, and how to work. */
export function brief(items: PlanItem[], id: string, pointers = ""): string {
  const byId = new Map(items.map((i) => [i.id, i]));
  const item = byId.get(id);
  if (!item) throw new Error(`no register item ${id}`);
  const ini = item.initiative ? byId.get(item.initiative) : undefined;
  const siblings = items.filter((i) => i.initiative && i.initiative === item.initiative && i.id !== id);
  const lines = [
    `Register item ${item.id} (${item.kind}, ${item.pri}): ${item.what}`,
    ini ? `It serves initiative ${ini.id}: ${ini.what}.` : "",
    item.needs.length ? `It builds on: ${item.needs.map((n) => `${n} (${byId.get(n)?.what ?? "?"})`).join("; ")}.` : "",
    siblings.length ? `Related work in the same initiative: ${siblings.map((s) => `${s.id} [${s.state}] ${s.what}`).join("; ")}.` : "",
    pointers,
    `Context: the repository's docs and register, and the needle MCP tools (orient, plan, stats, messages).`,
    `Make the smallest complete change that satisfies ${item.id}, with tests. Do not edit docs/register.md; needle records the item's state when your patch is applied.`,
    `If the item turns out to need a product or design decision, stop and say so in your summary instead of guessing.`,
  ];
  return lines.filter(Boolean).join("\n");
}
