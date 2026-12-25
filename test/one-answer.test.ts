// NS-940: every command that answers "what must run after this change?" is asked about the same shop and the same changes, and each is held to an answer
// worked out by hand (one-answer/shop.ts). Commands that agree can all be wrong: on the day this was written three of them were, in the same way.

import { expect, test } from "bun:test";
import { CASES, CLAIMS, NEVER, RED, Shop, type Case } from "./one-answer/shop.ts";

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
