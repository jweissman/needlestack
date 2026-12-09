// Effective status and dependency edges (NS-427), computed once. An item's own state is what its row says; its
// effective state also counts what it inherits: an item in a held initiative is held, and it waits on its
// initiative's prerequisites as well as its own. plan, punchlist, attention, sprint, stats and kanban all read
// this, so no view can disagree with another about what is held, open or blocking.

/** The fields this module reads (register.ts's Item and plan.ts's PlanItem both fit). */
export interface EffectiveInput {
  id: string;
  kind: string;
  state: string;
  needs: string[];
  initiative?: string;
}

export interface Blocker {
  id: string;
  /** "own" for the item's needs; "inherited" when it comes from its initiative. */
  from: "own" | "initiative";
  why: string;
}

export interface Effective {
  /** The item's own state, or "held" when it is held by its initiative. */
  state: string;
  /** Why it is held, when it is: "held: initiative I-3 is held" or "held: its own state". */
  heldWhy?: string;
  /** Unfinished prerequisites: own needs, then the initiative's. */
  blockers: Blocker[];
}

export type EffectiveMap = Map<string, Effective>;

export function effectiveOf(items: EffectiveInput[]): EffectiveMap {
  const byId = new Map(items.map((i) => [i.id, i]));
  const unfinished = (id: string) => byId.get(id)?.state !== "closed";
  const out: EffectiveMap = new Map();
  for (const i of items) {
    const parent = i.initiative ? byId.get(i.initiative) : undefined;
    const blockers: Blocker[] = i.needs.filter(unfinished).map((id) => ({ id, from: "own" as const, why: `needs ${id}` }));
    for (const id of parent?.needs ?? []) if (unfinished(id) && !blockers.some((b) => b.id === id)) blockers.push({ id, from: "initiative", why: `needs ${id} (prerequisite of initiative ${parent!.id})` });
    const inherited = i.state !== "closed" && i.kind !== "initiative" && parent?.state === "held";
    out.set(i.id, {
      state: inherited ? "held" : i.state,
      ...(i.state === "held" ? { heldWhy: "held: its own state" } : inherited ? { heldWhy: `held: initiative ${parent!.id} is held` } : {}),
      blockers,
    });
  }
  return out;
}
