import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSelector, selector } from "../../../packages/lang/src/select.ts";
import { plan } from "./plan.ts";
import { itemSelector } from "./register-item.ts";
import type { Item } from "./register.ts";
import { currentSprint, itemFields, itemPicker, planSprint, progress, rank, renderSprintFile, sprintLift, streamOf, writeSprint, type Stream } from "./sprint.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-sprint-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const item = (id: string, kind: string, pri: string, capability: string, o: Partial<Item> = {}): Item =>
  ({ id, what: `${id} ${kind}`, kind, state: "open", pri, capability, needs: [], tags: [], owner: "agent", ...o }) as unknown as Item;

test("selectors: fields, priorities by urgency, lists, tags, not and brackets; a selector is parsed, never run", () => {
  const i = item("NS-1", "defect", "P1", "pals", { tags: ["#ux/terminal"] });
  const is = (s: string) => selector(s)(itemFields(i));
  expect(is("facet = defects and pri <= P1")).toBe(true);
  expect(is("pri < P1")).toBe(false);
  expect(is("capability in (page, pals)")).toBe(true);
  expect(is("tag = terminal")).toBe(true);
  expect(is("not (kind = defect or kind = debt)")).toBe(false);
  expect(is('what ~ "ns-1 DEF"')).toBe(true);
  expect(is("owner != human")).toBe(true);
  // Words in quotes are values, not keywords.
  expect(selector('what ~ "and"')(() => "this and that")).toBe(true);
  expect(() => parseSelector("pri <=")).toThrow(/ends too soon/);
  expect(() => parseSelector("capability in pals")).toThrow(/needs a list/);
  expect(() => parseSelector("pri => P1")).toThrow(/not a comparison|unexpected/);
});

test("streams and sprints: each stream ranked by severity × prevalence; the sprint file is read back and lifts the plan", () => {
  const streams: Stream[] = [
    { name: "architecture", where: "facet = debt or capability = store" },
    { name: "experience", where: "capability in (pals, page)" },
  ];
  const items = [
    item("A-1", "debt", "P3", "pals"),
    item("A-2", "defect", "P2", "store"),
    item("E-1", "requirement", "P2", "pals"),
    item("E-2", "defect", "P1", "pals"),
    item("E-3", "defect", "P2", "page"),
    item("E-4", "requirement", "P3", "pals"),
    item("U-1", "requirement", "P2", "cli"),
  ];
  const which = streamOf(streams);
  // Debt goes to architecture wherever it lives: the first stream that picks an item has it.
  expect(items.map(which)).toEqual(["architecture", "architecture", "experience", "experience", "experience", "experience", "unsorted"]);
  const picks = rank(items, streams, { lookalikes: new Map([["E-3", 2]]), notes: ["the page flickers again (E-3)"] });
  const exp = picks.filter((p) => p.stream === "experience").map((p) => p.id);
  // The P1 defect first; the P2 defect seen twice more and noted rises above the P2 requirement.
  expect(exp.slice(0, 2)).toEqual(["E-2", "E-3"]);
  expect(picks.find((p) => p.id === "E-3")!.why).toEqual(["P2 defect", "2 look-alikes", "in 1 note"]);
  const sprint = planSprint(picks, streams, 2);
  expect([...sprint.keys()]).toEqual(["architecture", "experience", "unsorted"]);
  expect(sprint.get("experience")!.map((p) => p.id)).toEqual(["E-2", "E-3"]);
  // Written, read back, and running: its items rise in the plan and say why.
  const config = { sprint: { dir: "sprints", days: 14 } } as never;
  const path = writeSprint(root, config, renderSprintFile("S-?", new Date(), config, streams, sprint));
  expect(path).toBe("sprints/S-1.md");
  const s = currentSprint(root, config)!;
  expect(s.streams.map((x) => [x.name, x.ids])).toEqual([["architecture", ["A-2", "A-1"]], ["experience", ["E-2", "E-3"]], ["unsorted", ["U-1"]]]);
  const lift = sprintLift(root, config)!;
  const lifted = plan(items, undefined, lift).next.find((c) => c.item.id === "E-3")!;
  expect(lifted.reasons).toContain("in sprint S-1");
  // A closed duplicate is not delivered work, and is not left open either (NS-426).
  expect(progress(s, items.map((i) => (i.id === "E-2" ? { ...i, state: "closed", disposition: "duplicate" } : i))).find((p) => p.stream === "experience")).toMatchObject({ done: 0, total: 2, open: ["E-3"] });
  expect(progress(s, items.map((i) => (i.id === "E-2" ? { ...i, state: "closed" } : i))).find((p) => p.stream === "experience")).toMatchObject({ done: 1, total: 2, open: ["E-3"] });
});

test("NS-410: an unknown selector field is an error naming the fields; stream is a field, and a stream's own where cannot use it", () => {
  expect(() => itemSelector("strem = landing")).toThrow(/no field "strem".*the fields are id, what, kind.*facet, tag, issue, stream/);
  expect(() => itemSelector("stream = landing")).not.toThrow();
  expect(() => itemSelector("stream = landing", { inStream: true })).toThrow(/cannot use "stream"/);
  expect(() => streamOf([{ name: "a", where: "stream = b" }])).toThrow(/cannot use "stream"/);
  expect(() => streamOf([{ name: "a", where: "colour = b" }])).toThrow(/no field "colour"/);
  const config = { stream: { landing: { where: "capability = landing" } } } as never;
  const items = [item("L-1", "defect", "P1", "landing"), item("C-1", "defect", "P1", "cli")];
  const ids = (w: string) => items.filter(itemPicker(w, config)).map((i) => i.id);
  expect(ids("stream = landing")).toEqual(["L-1"]);
  expect(ids("stream = unsorted")).toEqual(["C-1"]);
  expect(() => itemPicker("stream = a and nope = 1", config)).toThrow(/no field "nope"/);
});

test("the plan says an item is a person's only when the register does: an empty owner is nobody's yet (NS-714)", () => {
  const streams: Stream[] = [{ name: "all", where: "kind = requirement" }];
  const items = [{ ...item("A-1", "requirement", "P2", "x"), owner: "human" }, { ...item("A-2", "requirement", "P2", "x"), owner: "" }, { ...item("A-3", "requirement", "P2", "x"), owner: "agent" }];
  const text = renderSprintFile("S-1", new Date(), {} as never, streams, planSprint(rank(items, streams, {}), streams, 5));
  expect(text.split("\n").filter((l) => l.startsWith("- [ ]")).map((l) => [l.slice(8, 11), l.includes("a person's")])).toEqual([["A-1", true], ["A-2", false], ["A-3", false]]);
});
