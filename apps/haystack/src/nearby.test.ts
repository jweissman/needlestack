import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { embedderOf, keptVectors, nearby, nearbyLines } from "./nearby.ts";
import { haystackDir } from "./state.ts";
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

let root = "";
afterEach(() => root && rmSync(root, { recursive: true, force: true }));
/** A clone to keep vectors in, and a model that says what it was asked for; `size` is how long its vectors are. */
function kept() {
  root = mkdtempSync(join(tmpdir(), "hs-nearby-"));
  Bun.spawnSync(["git", "init", "-q", root]);
  const asked: string[][] = [];
  const model = (size = 2) => (async (_: string, init: RequestInit) => {
    const input = (JSON.parse(String(init.body)) as { input: string[] }).input.map((t) => t.replace(/^clustering: /, ""));
    asked.push(input);
    return Response.json({ data: input.map((t) => ({ embedding: [...(VEC[t] ?? [0, 1]), ...Array(size - 2).fill(0)] })) });
  }) as unknown as typeof fetch;
  return { asked, model };
}

test("near-duplicates: a text the model was asked about is not asked about again, and the answer is the same; an edited one is", async () => {
  const { asked, model } = kept();
  const look = async (of: Item[], size?: number) => nearby("new text", of, nomic, model(size), { kept: await keptVectors(root, nomic) });
  const first = await look(items);
  expect(nearbyLines(await look(items))).toEqual(nearbyLines(first));
  expect(nearbyLines(first)).toEqual(nearbyLines(await nearby("new text", items, nomic, fake)));
  expect(asked).toEqual([["new text", "near same", "near close", "near closer", "near nearly", "far away"], ["new text"]]);
  // One edited in the middle: it alone is asked for, and each vector stays with its own text.
  const edited = items.map((i) => (i.id === "A-2" ? { ...i, what: "far away, now" } : i));
  const r = await look(edited);
  expect(asked.at(-1)).toEqual(["new text", "far away, now"]);
  expect(r.ok && r.near.map((n) => n.id)).toEqual(["A-1", "A-3"]);
  // Another model under the same name, whose vectors are longer: all are asked for again, and kept.
  expect(nearbyLines(await look(items, 3))).toEqual(nearbyLines(first));
  expect(asked.at(-1)).toHaveLength(6);
  await look(items, 3);
  expect(asked.at(-1)).toEqual(["new text"]);
});

test("near-duplicates: what one model said is not taken for another's, and a file that cannot be read keeps nothing", async () => {
  const { asked, model } = kept();
  await nearby("new text", items, nomic, model(), { kept: await keptVectors(root, nomic) });
  const other = { ...nomic, model: "other" };
  await nearby("new text", items, other, model(), { kept: await keptVectors(root, other) });
  expect(asked.at(-1)).toHaveLength(6);
  writeFileSync(join(haystackDir(root)!, "vectors.db"), "not a database, and long enough to be looked at as one".repeat(40));
  const r = await nearby("new text", items, nomic, model(), { kept: await keptVectors(root, nomic) });
  expect(asked.at(-1)).toHaveLength(6);
  expect(r.ok && r.near.map((n) => n.id)).toEqual(["A-1", "A-3", "A-2"]);
});
