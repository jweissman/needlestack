// The three facets of one register (health.ts weighs them; sprints and plans sort by them). An item's facet comes
// from its kind (defect, friction → defects; feature, requirement → features; debt → debt) or, for registers that tag
// rather than kind, a hashtag (#bug, #feature, #debt). A repository may say otherwise: [health] defects = [...].

import type { Item } from "./register.ts";

export type Facet = "defects" | "features" | "debt";
export const FACETS: Facet[] = ["defects", "features", "debt"];

export interface HealthConfig {
  defects?: string[];
  features?: string[];
  debt?: string[];
}

const KINDS: Record<Facet, string[]> = { defects: ["defect", "friction", "bug"], features: ["feature", "requirement"], debt: ["debt"] };
const TAGS: Record<Facet, string[]> = { defects: ["bug", "defect", "friction"], features: ["feature"], debt: ["debt", "techdebt", "tech-debt", "refactor", "cleanup"] };

/** The facet an item belongs to, if any: by kind first, then by hashtag. */
export function facetOf(i: Pick<Item, "kind"> & { tags?: string[] }, config: HealthConfig = {}): Facet | undefined {
  for (const f of FACETS) if ((config[f] ?? KINDS[f]).includes(i.kind)) return f;
  const tags = (i.tags ?? []).map((t) => t.toLowerCase().replace(/^#/, "").split("/").pop()!);
  for (const f of FACETS) if (tags.some((t) => TAGS[f].includes(t))) return f;
  return undefined;
}

// ---- Roles (NS-302): what an item is for, read from what the register already says, never a column to keep ----
//
//   observation   something seen: friction and notes. It informs; it promises nothing.
//   candidate     work that could be done: a requirement, a defect, debt, not yet taken on.
//   commitment    work taken on: active, in the running sprint, under an active initiative, or tagged #committed.
//
// Only committed leaf work (and what was delivered) counts toward delivery health. A repository that commits nothing
// in any of these ways is read as before, with every open item promised, and says so.

export type Role = "observation" | "candidate" | "commitment";
export const ROLES: Role[] = ["observation", "candidate", "commitment"];

export interface Commitments {
  /** The ids in the running sprint. */
  sprint?: Set<string>;
  /** Initiatives whose state is active. */
  initiatives?: Set<string>;
}

const OBSERVATION_KINDS = ["friction", "note"];

/** Whether an item has been taken on. */
export function committed(i: Pick<Item, "id" | "state" | "initiative"> & { tags?: string[] }, c: Commitments): boolean {
  return i.state === "active" || !!c.sprint?.has(i.id) || (!!i.initiative && !!c.initiatives?.has(i.initiative)) || (i.tags ?? []).includes("committed");
}

/** An item's role; initiatives frame work and have none. */
export function roleOf(i: Pick<Item, "id" | "kind" | "state" | "initiative"> & { tags?: string[] }, c: Commitments): Role | undefined {
  if (i.kind === "initiative") return undefined;
  if (committed(i, c)) return "commitment";
  return OBSERVATION_KINDS.includes(i.kind) ? "observation" : "candidate";
}

/** The running sprint and the active initiatives, from the items and the sprint's ids. */
export function commitmentsOf(items: Pick<Item, "id" | "kind" | "state">[], sprint?: Iterable<string>): Commitments {
  return { sprint: new Set(sprint ?? []), initiatives: new Set(items.filter((i) => i.kind === "initiative" && i.state === "active").map((i) => i.id)) };
}

/** Whether a repository commits to anything at all; when it does not, delivery is read as before. */
export const commitsAnything = (items: (Pick<Item, "id" | "kind" | "state" | "initiative"> & { tags?: string[] })[], c: Commitments) =>
  items.some((i) => i.kind !== "initiative" && i.state !== "closed" && committed(i, c));
