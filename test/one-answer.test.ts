// NS-940: every command that answers "what must run after this change?" is asked about the same shop and the same changes, and each is held to an answer
// worked out by hand (one-answer/shop.ts). Commands that agree can all be wrong: on the day this was written three of them were, in the same way.

import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CASES, CLAIMS, COUNTED, NEVER, NINE, RED, Shop, type Case } from "./one-answer/shop.ts";

/** The one that failed is in every answer; the rest are the case's. */
const all = (c: Case) => [...new Set([...c.due!, ...(c.apart ?? []), RED])].sort();
const lines = (text: string) => text.split("\n").filter(Boolean).sort();

/** Each command, what it answers with, and whether it takes a base. The one that runs what it names comes last: after it, they are proved. */
const ASKED: { words: string[]; based: boolean; specs: (out: string) => string[] }[] = [
  { words: ["assess", "--json"], based: true, specs: (o) => JSON.parse(o).must_run },
  { words: ["assess", "--ids"], based: true, specs: lines },
  { words: ["repo", "at-stake", "--ids"], based: false, specs: lines },
  { words: ["repo", "at-stake", "--json"], based: false, specs: (o) => JSON.parse(o).must_run.sort() },
];

for (const c of CASES)
  test.concurrent(`what must run after: ${c.name}`, async () => {
    const shop = await Shop.open();
    try {
      await c.change(shop);
      const base = c.base ? ["--base", c.base] : [];
      const ask = async (words: string[], based: boolean) => ({ asked: `hs ${words.join(" ")}`, ...(await shop.hs(...words, ...(based ? base : []))) });
      const answers = await Promise.all(ASKED.filter((a) => a.based || !c.base).map(async (a) => ({ ...(await ask(a.words, a.based)), specs: a.specs })));
      const ci = await ask(["ci", "--json"], true);
      if (!c.due) {
        // Not known is said by each, and is never "nothing": what does the asking may have no other sign.
        for (const a of [...answers, ci]) expect({ asked: a.asked, says: /provider:?\W*map|map[^\n]*was not read|not known/i.test(a.out + a.err) }).toEqual({ asked: a.asked, says: true });
        expect(ci.out + (await shop.hs("ci")).out).not.toContain("nothing to judge");
        expect((await shop.hs("check", "--changed")).code).toBe(1);
        return;
      }
      for (const a of answers) expect({ asked: a.asked, specs: a.specs(a.out) }).toEqual({ asked: a.asked, specs: all(c) });
      const apart = (JSON.parse(answers[0]!.out).apart as { spec: string }[]).map((x) => x.spec);
      expect(apart).toEqual(all(c).filter((s) => !c.due!.includes(s)));
      expect(JSON.parse(ci.out).reached?.specs ?? 0).toBe(all(c).length);
      // Looked up whatever the change, so it also has the one that never ran.
      const known = JSON.parse((await shop.hs("proofs", "--json")).out).specs as { spec: string; state: string }[];
      expect(known.filter((k) => k.state !== "proved").map((k) => k.spec).sort()).toEqual([...new Set([...all(c), "test/late.test.ts"])].sort());
      const checked = JSON.parse((await ask(["check", "--changed", "--json"], true)).out);
      expect(checked.specs.run).toBe(all(c).length);
    } finally {
      shop.close();
    }
  }, 60_000);

/** What each command says of each claim: proved, does not hold, or neither. */
const slug = (claim: string) => claim.replaceAll(" ", "-");
type Said = Record<string, "proved" | "broken" | "not proved">;
const expected = (c: Case): Said => Object.fromEntries(CLAIMS.map((x) => [slug(x), (c.broken ?? ["a scale is true"]).includes(x) ? "broken" : [...NEVER, ...(c.unproved ?? [])].includes(x) ? "not proved" : "proved"]));
const said = (rows: { name: string; holds?: unknown; proof?: string }[]): Said => Object.fromEntries(rows.map((r) => [r.name.split("/").at(-1)!, r.holds === false ? "broken" : r.proof === "runner" ? "proved" : "not proved"]));

for (const c of CASES.filter((c) => c.due))
  test.concurrent(`which claims are proved after: ${c.name}`, async () => {
    const shop = await Shop.open();
    try {
      await c.change(shop);
      const want = expected(c);
      const proved = Object.keys(want).filter((k) => want[k] === "proved").sort();
      const [pins, verify, proofs, readiness, assess] = await Promise.all([shop.hs("pins", "--json"), shop.hs("verify", "--json"), shop.hs("proofs", "--json"), Promise.all(["till", "shelf"].map((c) => shop.hs("readiness", c, "pins"))), shop.hs("assess", "--json", ...(c.base ? ["--base", c.base] : []))]);
      const events = (o: string) => o.split("\n").filter(Boolean).map((l) => JSON.parse(l));
      expect({ asked: "hs pins", ...said(events(pins.out).filter((e) => e.kind === "finding").map((e) => e.data)) }).toEqual({ asked: "hs pins", ...want });
      expect(pins.code).toBe(Object.values(want).includes("broken") ? 1 : 0);
      const lines = readiness.flatMap((r) => [...r.out.matchAll(/^ +([✓✗]) \w+\/(\S+) · (.*)$/gm)]);
      expect({ asked: "hs readiness", ...said(lines.map(([, mark, name, rest]) => ({ name: name!, holds: mark === "✓", ...(/· ran here$/.test(rest!) ? { proof: "runner" } : {}) }))) }).toEqual({ asked: "hs readiness", ...want });
      expect({ asked: "hs verify", code: verify.code }).toEqual({ asked: "hs verify", code: pins.code });
      expect({ asked: "hs proofs", proved: JSON.parse(proofs.out).pins.proved }).toEqual({ asked: "hs proofs", proved: proved.length });
      // Those that the change does not reach are not named by assess; of those it names, it says no more is proved than there is.
      const of = JSON.parse(assess.out).affected as { id: string; state: string }[];
      expect({ asked: "hs assess", proved: of.filter((a) => a.state === "proved" && !proved.includes(a.id.split("/").at(-1)!)).map((a) => a.id) }).toEqual({ asked: "hs assess", proved: [] });
    } finally {
      shop.close();
    }
  }, 60_000);

test("how many are open, and what belongs to a part of the map: each command that says it says the same", async () => {
  const shop = await Shop.open();
  try {
    shop.write("register.md", NINE);
    const json = async (...a: string[]) => JSON.parse((await shop.hs(...a, "--json")).out);
    const ids = async (...a: string[]) => lines((await shop.hs(...a, "--ids")).out);
    const [stats, kanban, defects, features, punchlist, readiness] = await Promise.all(["stats", "kanban", "defects", "features", "punchlist", "readiness"].map((w) => json(w)));
    const n = (x: string[]) => x.length;
    const { open, active, held, closed } = COUNTED;
    expect(stats.register).toMatchObject({ total: 9, by_state: { open: n(open) - n(active), active: n(active), held: n(held), closed: n(closed) } });
    expect((await shop.hs("stats", "register")).out).toContain("9 work items · 5 open (1 active) · 2 held · 2 closed");
    expect((await shop.hs("stats")).out).toMatch(/work +5 open/);
    expect((await shop.hs("atlas")).out).toMatch(/4 open, 2 held[^]*unmapped +1 item/); // S-8 has no place on the map
    const column = (t: string) => kanban.rows.find((r: { title: string }) => r.title === t).cards.map((c: { id: string }) => c.id).sort();
    expect([[...column("open"), ...column("active")].sort(), column("active"), column("held"), column("closed")]).toEqual([open, active, held, closed]);
    expect(defects).toMatchObject({ open: n(COUNTED.defects.open), held: COUNTED.defects.held, closed: COUNTED.defects.closed });
    expect(features).toMatchObject({ open: n(COUNTED.features.open), held: COUNTED.features.held, closed: COUNTED.features.closed });
    expect(await ids("defects", "list")).toEqual(COUNTED.defects.open);
    expect(await ids("features", "list")).toEqual(COUNTED.features.open);
    expect(punchlist.rows.map((r: { item: { id: string } }) => r.item.id).sort()).toEqual(COUNTED.defects.open);
    expect([readiness.defects.open, readiness.features.open]).toEqual([n(COUNTED.defects.open), n(COUNTED.features.open)]);
    for (const [part, of] of Object.entries(COUNTED.of)) {
      const [info, ready, context] = await Promise.all([json("info", part), json("readiness", part), json("context", part)]);
      expect(await ids("register", "--capability", part)).toEqual(of.all);
      expect(info.entries[0].belongs.map((b: { text: string }) => b.text.split(" ")[0]).sort()).toEqual(of.all);
      expect(info.entries[0].stands.map((b: { text: string }) => b.text)).toContain(of.says);
      expect([part, ready.open.map((i: { id: string }) => i.id).sort(), ready.held.length]).toEqual([part, of.open, of.all.length - of.open.length - 1]); // one of each is closed
      expect(context.parts.find((p: { part: string }) => p.part === "item").rows.map((r: { id: string }) => r.id).filter((id: string) => of.open.includes(id)).sort()).toEqual(of.open);
    }
  } finally {
    shop.close();
  }
}, 60_000);

test("hs next says that a claim is broken while it is, and not once the file is put back (NS-951)", async () => {
  const shop = await Shop.open();
  try {
    shop.write("src/scale.ts", "export const scale = 2;\n"); // so that nothing else is broken
    shop.commit("Mend the scale");
    shop.label('test("a label is flat"');
    expect((await shop.hs("verify")).code).toBe(1);
    expect((await shop.hs("next")).out).toContain("a claim no longer holds: shelf/a-label-is-plain");
    shop.git("checkout", "--", "test/label.test.ts");
    expect((await shop.hs("next")).out).not.toContain("no longer holds");
    // A claim that is taken out of the map is broken no more (NS-1118).
    shop.label('test("a label is flat"');
    expect((await shop.hs("verify")).code).toBe(1);
    const map = readFileSync(join(shop.root, "atlas.md"), "utf8");
    shop.write("atlas.md", map.split("\n").filter((l) => !/label is plain/.test(l)).join("\n"));
    expect((await shop.hs("next")).out).not.toContain("no longer holds");
    shop.write("atlas.md", map);
    expect((await shop.hs("next")).out).toContain("a claim no longer holds");
    // What else that verify found still stands.
    shop.label('test("a label is flat"');
    shop.write("register.md", "| id | what | kind | state |\n|---|---|---|---|\n| S-1 | one | defect | open |\n| S-1 | two | defect | open |\n");
    await shop.hs("verify");
    shop.git("checkout", "--", "test/label.test.ts");
    expect((await shop.hs("next")).out).toContain("duplicate id S-1");
  } finally {
    shop.close();
  }
}, 60_000);

test("a folder that a spec asked git in may go, and a project inside a larger one has records of its own (NS-949)", async () => {
  const shop = await Shop.open();
  try {
    shop.write("parts/a.txt", "a\n");
    shop.write("test/late.test.ts", 'import { expect, test } from "bun:test";\nimport { join } from "node:path";\ntest("a late one is late", () => { expect(Bun.spawnSync(["git", "ls-files", "--", "a.txt"], { cwd: join(import.meta.dir, "../parts") }).exitCode).toBe(0); });\n');
    shop.commit("Parts");
    await shop.hs("proofs", "run", "test/late.test.ts");
    const state = async (...at: string[]) => JSON.parse((await shop.hs(...at, "proofs", "test/late.test.ts", "--json")).out).specs[0].state;
    expect(await state()).toBe("proved");
    // Inside: the same path, and another file, that never ran.
    for (const f of [".haystack", "register.md", "atlas.md", "test/late.test.ts"]) shop.write(`inner/${f}`, await Bun.file(`${shop.root}/${f}`).text());
    expect(await state("--root", `${shop.root}/inner`)).toBe("must run");
    expect((await shop.hs("--root", `${shop.root}/inner`, "assess")).err).not.toContain("ENOENT");
    rmSync(`${shop.root}/parts`, { recursive: true });
    expect(await state()).toBe("must run");
    expect((await shop.hs("assess")).err).not.toContain("ENOENT");
  } finally {
    shop.close();
  }
}, 60_000);
