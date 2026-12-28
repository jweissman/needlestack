// NS-436: epics. Fixture items and configs; no network, no repository.

import { expect, test } from "bun:test";
import { epicMembership, epicsOf, epicsReport } from "./epics.ts";
import { lint } from "./lint.ts";
import { itemSelector } from "./register-item.ts";
import type { Item } from "./register.ts";
import { itemPicker, tally, viewOf, valuesOf } from "./sprint.ts";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const item = (id: string, o: Partial<Item> = {}): Item => ({ id, what: id, kind: "feature", state: "open", pri: "P2", needs: [], section: "", source: "r.md", line: 1, ...o }) as Item;

const config = {
  epic: {
    landing: { about: "landing", where: "capability = landing" },
    ux: { where: "tag = ux or capability = pals" },
  },
} as never;
const items = [
  item("I-1", { kind: "initiative", state: "active" }),
  item("I-2", { kind: "initiative", state: "held" }),
  item("L-1", { capability: "landing", state: "closed" }),
  item("L-2", { capability: "landing", state: "active" }),
  item("U-1", { capability: "pals", tags: ["ux"] }),
  item("B-1", { capability: "landing", tags: ["ux"], initiative: "I-1" }), // landing + ux + I-1: an overlap
  item("H-1", { capability: "cli", initiative: "I-2" }), // only in I-2, which is held: held in effect
  item("N-1", { capability: "cli" }), // in no epic
  item("N-2", { capability: "cli", state: "closed" }),
];

test("coverage: each epic by effective state and percent, totals, uncovered (initiatives excluded) and overlaps", () => {
  const view = viewOf(config);
  const r = epicsReport(items, epicsOf(config, items), view.epics!);
  expect(r.epics.map((e) => e.name)).toEqual(["landing", "ux", "I-1", "I-2"]);
  expect(r.epics.find((e) => e.name === "landing")).toMatchObject({ total: 3, closed: 1, active: 1, open: 1, held: 0, percent: 33 });
  expect(r.epics.find((e) => e.name === "ux")).toMatchObject({ total: 2, open: 2, percent: 0 });
  // The initiative rows read as epics: members are the items whose `initiative` names them; a held one holds its children.
  expect(r.epics.find((e) => e.name === "I-1")).toMatchObject({ total: 1, open: 1 });
  expect(r.epics.find((e) => e.name === "I-2")).toMatchObject({ total: 1, held: 1, open: 0 });
  expect(r.totals).toEqual({ work: 7, open: 3, active: 1, held: 1, closed: 2, refused: 0, percent: 29, covered: 5 });
  expect(r.uncovered).toEqual(["N-1", "N-2"]);
  expect(r.overlaps).toEqual([{ id: "B-1", epics: ["landing", "ux", "I-1"] }]);
});

test("`epic` is a selector field for --where, --by and --fields; a multi-valued field counts each epic", () => {
  const view = viewOf(config);
  const w = (src: string) => items.filter(itemPicker(src, config)).map((i) => i.id);
  expect(w("epic = ux")).toEqual(["U-1", "B-1"]);
  expect(w("epic = I-2")).toEqual(["H-1"]);
  expect(w("epic = landing and epic = ux")).toEqual(["B-1"]);
  expect(valuesOf(items[5]!, "epic", view)).toEqual(["landing", "ux", "I-1"]);
  const t = tally(items.filter((i) => i.kind !== "initiative"), ["epic"], view);
  expect(Object.fromEntries(t.counts.map((c) => [c.key.epic, c.n]))).toEqual({ landing: 3, ux: 2, "I-1": 1, "I-2": 1, "(none)": 2 });
  expect(() => itemSelector("epic = x")).not.toThrow();
});

test("the guard: neither a stream's nor an epic's where may use stream or epic", () => {
  expect(() => itemSelector("epic = a", { inStream: true })).toThrow(/stream's where cannot use "epic"/);
  expect(() => itemSelector("epic = a", { inEpic: true })).toThrow(/epic's where cannot use "epic"/);
  expect(() => itemSelector("stream = a", { inEpic: true })).toThrow(/epic's where cannot use "stream"/);
  expect(() => epicMembership({ epic: { a: { where: "epic = b" } } } as never, () => () => undefined)).toThrow(/cannot use "epic"/);
  expect(() => epicMembership({ epic: { a: { where: "nope = 1" } } } as never, () => () => undefined)).toThrow(/no field "nope"/);
});

test("lint: uncovered work is one warning once an epic is declared, with a count and the first ids; none declared is silent", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-epics-"));
  try {
    mkdirSync(join(root, "docs"));
    const rows = Array.from({ length: 8 }, (_, k) => `| X-${k + 1} | item | feature | open | P2 | ${k < 1 ? "landing" : "cli"} |`).join("\n");
    writeFileSync(join(root, "docs/register.md"), `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n${rows}\n`);
    const base = { register: { sources: ["docs/register.md"] } };
    const quiet = await lint(root, base as never);
    expect(quiet.warnings.filter((w) => w.rule === "epic-uncovered")).toEqual([]);
    const loud = await lint(root, { ...base, epic: { landing: { where: "capability = landing" } } } as never);
    const w = loud.warnings.filter((x) => x.rule === "epic-uncovered");
    expect(w).toHaveLength(1);
    expect(w[0]!.message).toBe("7 items are in no epic (X-2, X-3, X-4, X-5, X-6, …); hs epics uncovered lists them");
    const bad = await lint(root, { ...base, epic: { landing: { where: "epic = a" } } } as never);
    expect(bad.errors.map((e) => e.rule)).toContain("epic-where");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("work that was refused is not work that was done: it is counted apart and is in no percentage (NS-753)", () => {
  const row = (id: string, disposition?: string, state = "closed") => ({ ...items.find((i) => i.kind !== "initiative")!, id, state, initiative: "I-1", ...(disposition ? { disposition } : {}) }) as (typeof items)[number];
  const of = (...xs: (typeof items)[number][]) => epicsReport(xs, [{ name: "I-1" }], () => ["I-1"]).epics[0]!;
  expect(of(row("X-1", "wontfix"), row("X-2", "duplicate"))).toMatchObject({ total: 2, closed: 2, refused: 2, percent: 0 });
  expect(of(row("X-1", "wontfix"), row("X-2"), row("X-3", undefined, "open"))).toMatchObject({ total: 3, closed: 2, refused: 1, percent: 50 });
});
