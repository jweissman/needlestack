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
    const stats = await f.hs("stats", "all");
    expect(stats.code).toBe(0);
    // Narrative cells read by their leading state: 3 open, 4 closed, none unknown; the record and projection unread.
    expect(stats.stdout).toContain("7 work items · 3 open · 0 active · 4 closed   (doc/buglist.md)");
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

  test("claims proved in magpie's own spec language are verified through its provider, and none is dropped", async () => {
    await f.write(".haystack", `${await f.read(".haystack")}\n[provider.specs]\ndescription = "magpie .mag specs"\ncommand = "bun script/spec-pins.ts"\ninputs = ["spec/**", "src/**", "script/spec-pins.ts"]\n`);
    // hs pins --json is a stream of events; each pin is a finding.
    const findings = async () =>
      (await f.hs("pins", "--json")).stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === "finding").map((e) => e.data as { name: string; holds: boolean; detail: string[] });
    const names = (await findings()).map((p) => `${p.holds ? "✓" : "✗"} ${p.name}`);
    expect(names).toContain("✓ travel.road/roads-to-self");
    expect(names).toContain("✓ travel.sea/ferry-names-port");
    expect(names).toHaveLength(6);
    expect((await f.hs("verify")).code).toBe(0);
    // A broken spec fails the gate, with the runner's own words.
    const spec = await f.read("spec/travel.mag");
    await f.write("spec/travel.mag", spec.replace("= Dover by sea", "= Calais by sea"));
    const broken = (await findings()).find((p) => p.name === "travel.sea/ferry-names-port")!;
    expect([broken.holds, broken.detail]).toEqual([false, ["expected Calais by sea, got Dover by sea"]]);
    expect((await f.hs("verify")).code).toBe(1);
    await f.write("spec/travel.mag", spec);
  });

  test("wanted behaviour kept as scenarios is read as register items where it lives, and changed only through an adapter", async () => {
    const config = await f.read(".haystack");
    await f.write(".haystack", config.replace('sources = ["doc/buglist.md"]', 'sources = ["doc/buglist.md", "provider:specs"]'));
    // hs pins runs the provider and keeps its items (the step before ran it once already).
    await f.hs("pins");
    expect((await f.hs("lint", "--json")).json().errors).toEqual([]);
    const list = (await f.hs("register", "--json")).json();
    const kept = list.items.filter((i: { source: string }) => i.source === "provider:specs").map((i: { id: string; state: string; said?: string }) => `${i.id} ${i.state}`);
    expect(kept).toEqual(["MG-10 closed", "MG-11 closed", "MG-20 open", "MG-21 open"]);
    expect(list.faults).toEqual([]);
    const set = await f.hs("register", "set", "MG-20", "--state", "closed");
    expect(set.code).not.toBe(0);
    expect(set.stderr).toContain("MG-20 is kept by provider:specs where it lives; name an adapter");
    expect((await f.hs("verify")).code).toBe(0);
  });

  test("closing a narrative item changes its state word and keeps its evidence", async () => {
    const set = await f.hs("register", "set", "MG-1", "--state", "closed", "--apply");
    expect(set.code).toBe(0);
    expect(await f.read("doc/buglist.md")).toMatch(/\| MG-1 \| Roads loop when a town names itself \| fixed \(\d{4}-\d{2}-\d{2}\): acceptance: a road from a town to itself is empty \| P1 \|/);
  });

  test("with an adapter, changes follow magpie's own filing rules, and a destination hs cannot read is refused", async () => {
    const config = await f.read(".haystack");
    await f.write(".haystack", `${config.replace(/sources = \[[^\]]*\]/, (m) => `${m}\nadapter = "filing"`)}\n[provider.filing]\ndescription = "magpie's filing rules"\npatch = "bun script/register-adapter.ts"\n`);
    // A dry run says which files; nothing changes until --apply.
    const before = await f.read("doc/buglist.md");
    expect((await f.hs("register", "add", "--what", "Page footer overlaps", "--kind", "defect", "--capability", "page.render")).stdout).toContain("dry run: add PG-2 through adapter filing: doc/buglist.md");
    expect(await f.read("doc/buglist.md")).toBe(before);
    expect((await f.hs("register", "add", "--what", "Page footer overlaps", "--kind", "defect", "--capability", "page.render", "--apply")).code).toBe(0);
    expect(await f.read("doc/buglist.md")).toMatch(/\| PG-2 \| Page footer overlaps \| open \(\d{4}-\d{2}-\d{2}\) \| P2 \| page.render \|/);
    const wanted = await f.hs("register", "add", "--what", "Night trains", "--kind", "requirement", "--capability", "travel");
    expect(wanted.code).not.toBe(0);
    expect(wanted.stderr).toContain("wanted behaviour is a scenario in spec/*.mag");
    // Closing migrates the row to the record, with its evidence.
    expect((await f.hs("register", "set", "MG-3", "--state", "closed", "--apply")).code).toBe(0);
    expect(await f.read("doc/buglist.md")).not.toContain("| MG-3 |");
    expect(await f.read("doc/record/2024.md")).toMatch(/\| MG-3 \| Travel times drift on long trips \| fixed \(\d{4}-\d{2}-\d{2}\): progress: half the legs are timed \| P2 \|/);
    expect((await f.hs("verify")).code).toBe(0);
  });
});
