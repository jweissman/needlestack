import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addToFleet, fleetNext, fleetOf, fleetView, readFleetFile, removeFromFleet, renderFleet } from "./fleet.ts";
import { facetOf, health, renderHealth } from "./health.ts";
import type { Item } from "./register.ts";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "hs-health-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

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

function repo(name: string, rows: string[]) {
  const root = join(dir, name);
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["docs/register.md"]\n`);
  writeFileSync(join(root, "docs/register.md"), `# Register\n\n| id | what | kind | state | pri | owner |\n| --- | --- | --- | --- | --- | --- |\n${rows.join("\n")}\n`);
  return root;
}

test("the fleet: repositories side by side, read-only; a P0 anywhere comes first; your own list is kept in a file", async () => {
  const a = repo("alpha", ["| AL-1 | the parser loses comments | defect | open | P1 | agent |", "| AL-2 | export to csv | requirement | open | P2 | agent |"]);
  const b = repo("beta", ["| BE-1 | crash on empty input | defect | open | P0 | human |", "| BE-2 | old config loader | debt | open | P3 | agent |"]);
  const file = join(dir, "fleet.toml");
  addToFleet(b, undefined, file);
  expect(readFleetFile(file)).toEqual([{ name: "beta", path: b }]);
  const entries = fleetOf(a, { fleet: { projects: [] } }, file);
  expect(entries.map((e) => e.name)).toEqual(["alpha", "beta"]);
  const view = await fleetView([...entries, { name: "gone", path: join(dir, "gone") }]);
  expect(view.map((p) => [p.name, p.ok])).toEqual([["alpha", true], ["beta", true], ["gone", false]]);
  expect(fleetNext(view).map((n) => n.id)[0]).toBe("BE-1");
  // A focus keeps one facet across the fleet.
  const debt = await fleetView(entries, { focus: "debt" });
  expect(fleetNext(debt).map((n) => n.id)).toEqual(["BE-2"]);
  expect(renderFleet(view)).toContain("gone");
  expect(removeFromFleet("beta", file)).toBe(true);
  expect(readFleetFile(file)).toEqual([]);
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
