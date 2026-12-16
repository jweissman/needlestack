import { describe, expect, test } from "bun:test";
import { brief, type PlanItem } from "./plan.ts";

const item = (id: string, over: Partial<PlanItem> = {}): PlanItem => ({ id, what: `${id} work`, kind: "requirement", state: "open", pri: "P2", needs: [], ...over });

const ITEMS: PlanItem[] = [
  item("I-1", { kind: "initiative", state: "active", pri: "P1", what: "Big goal" }),
  item("A", { initiative: "I-1", owner: "agent" }),
  item("B", { initiative: "I-1", owner: "agent", needs: ["A"] }),
  item("F", { initiative: "I-1", owner: "agent", state: "closed" }),
];

describe("brief", () => {
  test("an agent's brief places the item in its initiative and dependencies", () => {
    const text = brief(ITEMS, "B");
    expect(text).toContain("Register item B (requirement, P2): B work");
    expect(text).toContain("It serves initiative I-1: Big goal.");
    expect(text).toContain("It builds on: A (A work).");
    expect(text).toContain("Do not edit docs/register.md");
  });

  test("an agent's brief carries pointers when given them", () => {
    expect(brief(ITEMS, "B", "Likely files: src/b.ts (work).")).toContain("F [closed] F work.\nLikely files: src/b.ts (work).\nContext:");
  });
});
