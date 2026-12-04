// Adopting hs in a repository with years of history (examples/magpie), shaped like the first outside adoption
// (docs/design/2026-12-04-kyrie-adoption.md): narrative status cells, old priorities, a consolidated table, broad
// families, shared claims, an archive and a generated file. hs reads it as it is and rewrites nothing to fit.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fixture, type Fixture } from "./harness.ts";

describe("adopting a repository with history", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture({}, "magpie")));
  afterAll(() => f.cleanup());

  test("before init, the live register is read and history is not", async () => {
    const stats = await f.hs("stats");
    expect(stats.code).toBe(0);
    // Narrative cells read by their leading state: 3 open, 4 closed, none unknown; the record and projection unread.
    expect(stats.stdout).toContain("7 items · 3 open · 0 active · 4 closed   (doc/buglist.md)");
  });

  test("init observes one authority first, says why, and finds the feature map", async () => {
    const r = await f.hs("init");
    expect(r.stdout).toContain('# reading doc/buglist.md: named like a register (7 rows, 3 open)\n[register]\nsources = ["doc/buglist.md"]');
    expect(r.stdout).toContain("#   doc/record/2024.md: history: its path says archive or record");
    expect(r.stdout).toContain("#   doc/generated/projection.md: generated: it says not to edit it");
    expect(r.stdout).toContain('[atlas]\nsource = "doc/features.md"');
    expect((await f.hs("init", "--apply")).stdout).toContain("wrote .haystack");
  });

  test("lint is quiet about history and names what a person must decide", async () => {
    const first = (await f.hs("lint", "--json")).json();
    expect(first.errors).toEqual([]);
    // Old priorities on closed rows are history, not warnings; these three are decisions.
    expect(first.warnings.map((w: { rule: string; message: string }) => `${w.rule} ${w.message.split(" ").slice(0, 2).join(" ")}`)).toEqual([
      "id-prefix PG-1 does",
      "id-prefix SS-1 does",
      'unmapped-capability capability "page-ui"',
    ]);
    // The person says the table holds three prefixes, and where page-ui belongs.
    const config = await f.read(".haystack");
    await f.write(".haystack", config.replace('sources = ["doc/buglist.md"]', 'sources = ["doc/buglist.md"]\nprefixes = ["PG", "SS"]').replace('source = "doc/features.md"', 'source = "doc/features.md"\naliases = { "page-ui" = "page.render" }'));
    const second = (await f.hs("lint", "--json")).json();
    expect([second.errors, second.warnings]).toEqual([[], []]);
  });

  test("the atlas keeps broad families on their section, and shared claims as two pins", async () => {
    const atlas = (await f.hs("atlas", "--json")).json();
    const travel = atlas.nodes[0].children[0];
    expect(travel.key).toBe("travel");
    expect(travel.direct.map((i: { id: string }) => i.id)).toEqual(["MG-3", "MG-5"]);
    expect(travel.rollup.items).toBe(4);
    expect(atlas.unmapped).toEqual([]);
    expect(atlas.totals.pins).toBe(4);
    const verify = await f.hs("verify");
    expect(verify.code).toBe(0);
  });

  test("closing a narrative item changes its state word and keeps its evidence", async () => {
    const set = await f.hs("register", "set", "MG-1", "--state", "closed", "--apply");
    expect(set.code).toBe(0);
    expect(await f.read("doc/buglist.md")).toMatch(/\| MG-1 \| Roads loop when a town names itself \| fixed \(\d{4}-\d{2}-\d{2}\): acceptance: a road from a town to itself is empty \| P1 \|/);
  });
});
