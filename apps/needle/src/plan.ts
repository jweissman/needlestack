// The planner lives in Haystack (it is a projection over the register); needle adds job state and the agent's brief.
import type { PlanItem } from "../../haystack/src/plan.ts";
export * from "../../haystack/src/plan.ts";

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
