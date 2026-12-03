import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPals } from "./pals.ts";
import { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { review, splitAsks } from "./review.ts";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "pals-review-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("a pal's asks are split from its words; an ask about an id that is not on the backlog is not sent", () => {
  expect(splitAsks("READY: K-2 — bigger; LOOKALIKE: K-2 K-9 — same", new Set(["K-1", "K-2"])).asks).toEqual(["READY: K-2 — bigger"]);
  expect(splitAsks("Start with K‑1.\nREADY: K‑1 — small\nLOOKALIKE: K-1 K-77 — same\nNOTE: tidy up\nNOTE: and again", new Set(["K-1", "K-2"]))).toEqual({
    said: "Start with K-1.",
    asks: ["READY: K-1 — small", "NOTE: tidy up"],
    dropped: ["LOOKALIKE: K-1 K-77 — same"],
  });
});

test("pals review the backlog sheet in turns, groomer first; their asks go to Haystack's outbox, nothing else", async () => {
  const box = new Postbox({ home: dir });
  box.publish({ publisher: "haystack", topic: "demo/backlog", title: "demo backlog", summary: "2 ready", highlights: [], source: "/demo", data: { next: [{ id: "K-1", pri: "P1", kind: "defect", what: "one", reasons: [] }, { id: "K-2", pri: "P2", kind: "defect", what: "two", reasons: [] }] } });
  const said: Record<string, string> = { mouse: "K-1 is small. Let's go.\nREADY: K-1 — small", donkey: "Charlie, K-2 matters more.\nREADY: K-2 — it bites people\nREADY: K-99 — invented" };
  const pals = createPals({ postbox: box, voices: { fake: (w) => ({ body: said[w.name.split("-").at(-1)!] ?? "" }) } });
  const donkey = pals.adopt({ animal: "donkey", voice: "fake" });
  const mouse = pals.adopt({ animal: "mouse", voice: "fake", display: "Charlie" });
  const r = await review(pals);
  expect(r!.turns.map((t) => [t.post.from.name, t.said])).toEqual([
    [mouse.name, "K-1 is small. Let's go."],
    [donkey.name, "Charlie, K-2 matters more."],
  ]);
  expect(box.posts({ board: "outbox", to: "haystack" }).map((p) => `${p.from.name}: ${p.body}`)).toEqual([`${mouse.name}: READY: K-1 — small`, `${donkey.name}: READY: K-2 — it bites people`]);
  expect(r!.turns[1]!.dropped).toEqual(["READY: K-99 — invented"]);
});
