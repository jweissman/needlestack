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

/** Who waits on whom, transitively, among open items: what closing each would open. */
function unblocking(tasks: PlanItem[], unmet: (i: PlanItem) => string[]): (id: string) => string[] {
  const dependents = new Map<string, Set<string>>();
  for (const t of tasks) {
    if (isClosed(t)) continue;
    for (const n of unmet(t)) dependents.set(n, (dependents.get(n) ?? new Set()).add(t.id));
  }
  return (id) => {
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
}

/** One ready item with its score, and a reason for each thing that added to it. */
function candidate(t: PlanItem, { work, parent, opens, sprint, byId }: { work?: ItemWork; parent?: PlanItem; opens: string[]; sprint?: { id: string; ids: Set<string> }; byId: Map<string, PlanItem> }): Candidate {
  const reasons: string[] = [t.pri || "no priority"];
  let score = priWeight(t.pri);
  const add = (n: number, why: string) => void ((score += n), reasons.push(why));
  // A failed, cancelled or rejected agent attempt goes to a person before any agent tries again.
  const lastAttempt = work && (work.status === "failed" || work.status === "cancelled" || work.status === "rejected") ? work : undefined;
  if (lastAttempt) add(0, `last agent attempt ${lastAttempt.status} (job ${lastAttempt.job}): review before retrying`);
  const active = parent?.state === "active";
  if (parent) add(priWeight(parent.pri) / 2 + (active ? 15 : 0), `${parent.id} ${parent.pri}${active ? ", active" : ""}`);
  if (opens.length) add(opens.length * 8, `unblocks ${opens.length}: ${opens.slice(0, 4).join(" ")}${opens.length > 4 ? " …" : ""}`);
  if (t.kind === "friction" || t.kind === "defect") add(5, t.kind);
  if (t.state === "active") add(10, "already active");
  // A human decision that unblocks agents is worth more than its own priority says.
  if (t.owner === "human" && opens.some((o) => byId.get(o)?.owner === "agent")) add(10, "decision unblocks agent work");
  // The running sprint (hs sprint): what the team chose to finish now comes before what merely could be.
  if (sprint?.ids.has(t.id)) add(15, `in sprint ${sprint.id}`);
  return { item: t, score, reasons, unblocks: opens, for: t.owner === "agent" && !lastAttempt ? "agent" : "human" };
}

/** Each initiative with its members, by where they stand. The lists are grouped once, not once per initiative per list. */
function initiativeViews(initiatives: PlanItem[], tasks: PlanItem[], byId: Map<string, PlanItem>, at: Pick<Plan, "next" | "inProgress" | "blocked">): InitiativeView[] {
  const group = <T>(rows: T[], of: (r: T) => string | undefined): Map<string, T[]> => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = of(r);
      if (k !== undefined) (m.get(k) ?? m.set(k, []).get(k)!).push(r);
    }
    return m;
  };
  const membersOf = group(tasks, (t) => t.initiative);
  const progressOf = group(at.inProgress, (p) => p.item.initiative);
  const readyOf = group(at.next, (c) => c.item.initiative);
  const blockedOf = group(at.blocked, (b) => b.item.initiative);
  const views = initiatives.map((ini): InitiativeView => {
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
  return views.sort((a, b) => priWeight(b.pri) - priWeight(a.pri) || byNumber(a.id, b.id));
}

/** A-2 before A-10. Made once: localeCompare with options makes one for each of the 20,000 pairs of a long register. */
const byNumber = new Intl.Collator(undefined, { numeric: true }).compare;

const busy = (w: ItemWork | undefined): w is ItemWork => !!w && (w.status === "queued" || w.status === "running" || !!w.awaitingReview);

export function plan(items: PlanItem[], work: Map<string, ItemWork> = new Map(), sprint?: { id: string; ids: Set<string> }): Plan {
  const byId = new Map(items.map((i) => [i.id, i]));
  const tasks = items.filter((i) => i.kind !== "initiative");
  // An item waits on its own needs and on its initiative's needs (effective.ts); held is own or inherited.
  const eff = effectiveOf(items);
  const unmet = (i: PlanItem): string[] => eff.get(i.id)!.blockers.map((b) => b.id);
  const unblocks = unblocking(tasks, unmet);

  const next: Candidate[] = [];
  const inProgress: Plan["inProgress"] = [];
  const blocked: Plan["blocked"] = [];
  const held: PlanItem[] = [];
  for (const t of tasks) {
    const parent = t.initiative ? byId.get(t.initiative) : undefined;
    if (isClosed(t) || isClosed(parent)) continue;
    const w = work.get(t.id);
    const waiting = unmet(t);
    if (eff.get(t.id)!.state === "held") held.push(t);
    else if (busy(w)) inProgress.push({ item: t, work: w });
    else if (waiting.length) blocked.push({ item: t, on: waiting });
    else next.push(candidate(t, { work: w, parent, opens: unblocks(t.id), sprint, byId }));
  }
  next.sort((a, b) => b.score - a.score || byNumber(a.item.id, b.item.id));

  return {
    initiatives: initiativeViews(items.filter((i) => i.kind === "initiative"), tasks, byId, { next, inProgress, blocked }),
    next,
    inProgress,
    blocked,
    held,
    unassigned: tasks.filter((t) => !t.initiative && !isClosed(t)).map((t) => t.id),
  };
}
