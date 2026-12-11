import { expect, test } from "bun:test";
import { embedderOf, nearby, nearbyLines } from "./nearby.ts";
import type { Item } from "./register.ts";

const item = (id: string, what: string, kind = "defect") => ({ id, what, kind }) as Item;
const items = [
  item("A-1", "near same"),
  item("A-2", "near close"),
  item("A-3", "near closer"),
  item("A-4", "near nearly"),
  item("A-5", "far away"),
  item("A-6", "near same", "initiative"),
];
// A fake nomic: each text's vector is fixed by its words, so cosines are known.
const VEC: Record<string, number[]> = {
  "new text": [1, 0],
  "near same": [1, 0],
  "near closer": [0.95, 0.31],
  "near close": [0.9, 0.44],
  "near nearly": [0.85, 0.53],
  "far away": [0, 1],
};
const fake = (async (_url: string, init: RequestInit) => {
  const { input } = JSON.parse(String(init.body)) as { input: string[] };
  return Response.json({ data: input.map((t) => ({ embedding: VEC[t.replace(/^clustering: /, "")]! })) });
}) as unknown as typeof fetch;
const nomic = { endpoint: "http://local/v1", model: "nomic" };

test("near-duplicates: the three most similar items at or above 0.88, initiatives left out", async () => {
  const r = await nearby("new text", items, nomic, fake);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.near.map((n) => n.id)).toEqual(["A-1", "A-3", "A-2"]);
  expect(r.near.every((n) => n.score >= 0.88)).toBe(true);
  const lines = nearbyLines(r);
  expect(lines[0]).toContain("merge into one, or write it so the difference shows");
  expect(lines[1]).toBe("  1.00 A-1: near same");
});

test("near-duplicates: nothing at or above 0.88 says nothing", async () => {
  const r = await nearby("new text", [item("A-5", "far away")], nomic, fake);
  expect(r).toEqual({ ok: true, near: [] });
  expect(nearbyLines(r)).toEqual([]);
});

test("near-duplicates: no embedding model answering says so and carries on", async () => {
  const down = (async () => {
    throw new TypeError("connection refused");
  }) as unknown as typeof fetch;
  const r = await nearby("new text", items, nomic, down);
  expect(r.ok).toBe(false);
  expect(nearbyLines(r)[0]).toBe("no near-duplicate check: nomic at http://local/v1: unreachable");
  const bad = (async () => new Response("no model", { status: 404 })) as unknown as typeof fetch;
  expect(nearbyLines(await nearby("new text", items, nomic, bad))[0]).toContain("HTTP 404");
  expect(embedderOf({ HAYSTACK_EMBED_ENDPOINT: "" })).toBeNull();
  expect(embedderOf({})?.model).toContain("nomic-embed-text");
});

test("near-duplicates: 0.85 is plainly different, not a look-alike (NS-454; 0.82 flagged almost every add)", async () => {
  const r = await nearby("new text", [item("A-4", "near nearly")], nomic, fake);
  expect(r).toEqual({ ok: true, near: [] });
});
