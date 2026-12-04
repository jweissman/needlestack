// Pals that look after parts of the project (NS-279): each animal's area is a selector over the open items Haystack
// publishes; a question touching an area brings its owner in first; /report is each part in a line.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { areaItems, areaOf, createPals, ranked } from "./pals.ts";
import { chat } from "./tui.ts";
import type { Wake } from "./voices.ts";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "pals-areas-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const item = (id: string, over: Record<string, unknown>) => ({ id, what: `${id} thing`, kind: "defect", state: "open", pri: "P2", capability: "", facet: "defects", stream: "", sprint: "no", tags: [], needs: [], owner: "", ...over });
const publishItems = (box: Postbox) =>
  box.publish({
    publisher: "haystack",
    topic: "orchard/items",
    title: "orchard open items",
    summary: "4 open",
    data: {
      items: [
        item("OR-5", { pri: "P1", what: "NaN apples crash the basket" }),
        item("OR-6", { pri: "P2" }),
        item("OR-8", { kind: "requirement", facet: "features", pri: "P2", sprint: "yes" }),
        item("OR-7", { kind: "debt", facet: "debt", pri: "P3", state: "held" }),
      ],
    },
  });

const script = (lines: string[]) => ({ async *[Symbol.asyncIterator]() { for (const l of lines) yield l; } });

test("each animal looks after a part, as a selector; pals.toml may move it; company has none", () => {
  const box = new Postbox({ home: dir });
  publishItems(box);
  expect(areaOf({ name: "quick-fox", reads: ["*"] })).toEqual({ name: "defects", owns: "kind = defect" });
  expect(areaItems(box, "kind = defect").map((i) => i.id)).toEqual(["OR-5", "OR-6"]);
  expect(areaItems(box, "pri <= P1").map((i) => i.id)).toEqual(["OR-5"]);
  expect(areaItems(box, "sprint = yes").map((i) => i.id)).toEqual(["OR-8"]);
  expect(areaOf({ name: "quick-fox", reads: ["*"], area: "the page", owns: "capability in (page)" })).toEqual({ name: "the page", owns: "capability in (page)" });
  expect(areaOf({ name: "jolly-frog", reads: [] })).toBeUndefined();
  // A selector that does not parse picks nothing, rather than everything.
  expect(areaItems(box, "kind ==== (")).toEqual([]);
});

test("a question about a part brings its owner in first; on the project, a pal is given its own items", async () => {
  const box = new Postbox({ home: dir });
  publishItems(box);
  const seen: Wake[] = [];
  const pals = createPals({ postbox: box, voices: { spy: (w) => (seen.push(w), { body: `${w.name} on it` }) }, library: false });
  const fox = pals.adopt({ animal: "fox", voice: "spy", reads: ["*"] });
  const dragon = pals.adopt({ animal: "dragon", voice: "spy", reads: ["*"] });
  expect(ranked([dragon, fox], "any new defects this week?", [])[0]).toBe(fox.name);
  expect(ranked([fox, dragon], "which features are wanted next?", [])[0]).toBe(dragon.name);
  await pals.talk(fox.name, "how are the defects looking?", { name: "joe" });
  expect(seen[0]!.area).toMatchObject({ name: "defects", open: 2, urgent: 1 });
  expect(seen[0]!.area!.items.map((i) => i.id)).toEqual(["OR-5", "OR-6"]);
});

test("/report: a card of each part from the items, then one line from each pal about its own", async () => {
  const box = new Postbox({ home: dir });
  publishItems(box);
  const asked: string[] = [];
  const pals = createPals({ postbox: box, voices: { spy: (w) => (asked.push(w.mail.at(-1)!.body), { body: `${w.area?.items[0]?.id ?? "quiet"} first` }) }, library: false });
  pals.adopt({ animal: "fox", voice: "spy", reads: ["*"] });
  pals.adopt({ animal: "dragon", voice: "spy", reads: ["*"] });
  pals.adopt({ animal: "frog", voice: "spy", reads: [] });
  let out = "";
  await chat(pals, [], { write: (t) => (out += t), lines: script(["/report"]), you: { name: "joe", emoji: "🧑" }, tty: false });
  expect(out).toContain("where things stand, by part");
  expect(out).toMatch(/defects · 2 open, 1 P0\/P1 · first OR-5 NaN apples/);
  expect(out).toMatch(/features and what is wanted · 1 open · first OR-8/);
  // Company is not asked to report; each owner is asked about its own part, with its items.
  expect(asked).toHaveLength(2);
  expect(out).toContain("OR-5 first");
  expect(out).toContain("OR-8 first");
});
