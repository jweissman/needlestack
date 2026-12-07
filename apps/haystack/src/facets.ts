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
