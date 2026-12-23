import { expect, test } from "bun:test";
import { facetOf, health, renderHealth, renderHealthColor } from "./health.ts";
import type { Item } from "./register.ts";

const item = (id: string, kind: string, state: string, pri = "P2", tags: string[] = []): Item => ({ id, what: id, kind, state, pri, needs: [], tags, owner: "agent" }) as unknown as Item;

test("facets: an item's kind says whether it is a defect, a feature or debt; a hashtag does where there are no kinds", () => {
  expect(facetOf({ kind: "friction" })).toBe("defects");
  expect(facetOf({ kind: "requirement" })).toBe("features");
  expect(facetOf({ kind: "debt" })).toBe("debt");
  expect(facetOf({ kind: "task", tags: ["#parser/refactor"] })).toBe("debt");
  expect(facetOf({ kind: "task", tags: ["bug"] })).toBe("defects");
  expect(facetOf({ kind: "direction" })).toBeUndefined();
  expect(facetOf({ kind: "chore" }, { debt: ["chore"] })).toBe("debt");
});

test("health: open defects by priority, features delivered and proven, debt with slipped ratchets; unknown when there is nothing to read", () => {
  const items = [item("A-1", "defect", "open", "P1"), item("A-2", "defect", "closed"), item("A-3", "feature", "closed"), item("A-4", "feature", "open"), item("A-5", "debt", "open", "P3"), item("A-6", "feature", "held")];
  const h = health(items, { pins: { total: 4, holding: 2 }, ratchets: [{ status: "regressed" }, { status: "held" }], untriaged: 3 });
  expect(h.facets.defects).toMatchObject({ open: 1, top: ["A-1"], known: true });
  // Held features are not promised yet: one of two delivered, half the pins hold.
  expect(h.facets.features.says).toBe("1 of 2 delivered · 2/4 pins hold");
  expect(h.facets.features.score).toBe(50);
  expect(h.facets.debt.says).toBe("1 open · 1 ratchet slipped");
  expect(h.score).toBeGreaterThan(0);
  expect(h.score).toBeLessThan(100);
  // Worse defects, lower meter.
  expect(health([...items, item("A-7", "defect", "open", "P0")]).facets.defects.score).toBeLessThan(h.facets.defects.score);
  // No register: not "thriving", unknown.
  const none = health([]);
  expect(none.word).toBe("unknown");
  expect(renderHealth(none)).toContain("no register to read yet");
  // No features promised: the features facet does not count, and says so.
  const noFeatures = health([item("B-1", "defect", "closed")]);
  expect(noFeatures.facets.features.known).toBe(false);
  expect(noFeatures.score).toBe(100);
});

test("roles are read from what the register says: observations, candidates, commitments; only committed work is promised (NS-302)", async () => {
  const { roleOf, commitmentsOf } = await import("./facets.ts");
  const under = (i: Item, initiative: string) => ({ ...i, initiative }) as Item;
  const items = [
    item("I-1", "initiative", "active"),
    item("I-2", "initiative", "open"),
    under(item("R-1", "requirement", "open"), "I-1"), // under an active initiative
    under(item("R-2", "requirement", "open"), "I-2"), // under one not taken on
    item("R-3", "requirement", "open"), // in the sprint
    item("R-4", "requirement", "active"),
    item("R-5", "requirement", "open", "P2", ["committed"]),
    item("R-6", "requirement", "closed"),
    item("R-7", "requirement", "open"),
    item("F-1", "friction", "open"),
    item("F-2", "friction", "open"),
  ];
  const c = commitmentsOf(items, ["R-3", "F-2"]);
  expect(Object.fromEntries(items.map((i) => [i.id, roleOf(i, c)]))).toEqual({
    "I-1": undefined, "I-2": undefined,
    "R-1": "commitment", "R-2": "candidate", "R-3": "commitment", "R-4": "commitment", "R-5": "commitment", "R-6": "candidate", "R-7": "candidate",
    "F-1": "observation", "F-2": "commitment", // friction taken into a sprint is work
  });

  // Delivery counts what was delivered and what is committed; candidates are named, not counted.
  const h = health(items, { commitments: c });
  expect(h.facets.features.says).toBe("1 of 5 promised delivered · 2 candidates not counted");
  expect(h.facets.features.score).toBe(20);
  // Without commitments every open item is promised, as before: R-1..R-7 all count.
  expect(health(items).facets.features.says).toBe("1 of 7 delivered");
  // A register that commits to nothing anywhere is read as before too, not as nothing promised.
  const none = items.filter((i) => i.kind !== "initiative").map((i) => ({ ...i, state: i.state === "active" ? "open" : i.state, tags: [] }) as Item);
  expect(health(none, { commitments: commitmentsOf(none, []) }).facets.features.says).toBe("1 of 7 delivered");
});

test("NS-426: health counts a closed duplicate or wontfix feature as closed, not delivered or promised; a bare closed row is delivered", () => {
  const closed = (id: string, disposition?: string) => ({ ...item(id, "feature", "closed"), ...(disposition ? { disposition } : {}) }) as Item;
  const h = health([closed("F-1"), closed("F-2", "duplicate"), closed("F-3", "wontfix"), closed("F-4", "delivered"), item("F-5", "feature", "open")]);
  expect(h.facets.features.says).toBe("2 of 3 delivered");
});

test("health leads with its parts, and the one number says what it covers and what it is not (NS-303)", () => {
  const h = health([item("B-1", "defect", "open", "P1")]);
  expect(h.coverage).toEqual({ judged: ["defects"], unknown: ["features", "debt", "cold"] });
  const lines = renderHealth(h, "stand").split("\n");
  expect(lines[0]).toBe("HEALTH  stand");
  expect(lines[1]).toStartWith("  defects ");
  expect(lines[5]).toContain("an indicator from 1 of 4 parts (nothing to judge features or debt or newcomers by), for this repository over time and not against another");
  const colour = Bun.stripANSI(renderHealthColor(h, "stand"));
  expect(colour.indexOf("Defects")).toBeLessThan(colour.indexOf(h.word.toUpperCase()));
  expect(colour).toContain("an indicator from 1 of 4 parts");
});

test("NS-744: debt nobody recorded is not tracked, never 100; what is recorded and closed is; and each part says what it counts and how to have it judged", () => {
  const h = health([item("B-1", "defect", "closed")], { ratchets: [{ status: "held" }] });
  expect(h.facets.debt).toMatchObject({ known: false, says: "not tracked: no item was ever recorded as debt (1 ratchet held)" });
  const said = renderHealth(h);
  expect(said).toMatch(/debt +·+ +\? +not tracked/);
  expect(said).toContain('debt      hs register add --kind debt --what "what slows the work down" --apply');
  expect(said).toContain("newcomers hs help cold");
  expect(said).toContain("20%  what slows the work down");
  expect(Bun.stripANSI(renderHealthColor(h))).toContain("to have it judged: hs register add --kind debt");
  // Closed debt was tracked; and what counts against a repository counts though no item says debt.
  expect(health([item("B-2", "debt", "closed")]).facets.debt).toMatchObject({ known: true, score: 100, says: "none open, of 1 recorded" });
  expect(health([item("B-1", "defect", "closed")], { ratchets: [{ status: "regressed" }] }).facets.debt).toMatchObject({ known: true, score: 75 });
  // One promise not kept is not 100.
  const many = Array.from({ length: 400 }, (_, i) => item(`F-${i}`, "feature", i ? "closed" : "open"));
  expect(health(many).facets.features.score).toBe(99);
});
