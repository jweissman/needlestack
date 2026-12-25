// NS-940: every command that answers "what must run after this change?" is asked about the same shop and the same changes, and each is held to an answer
// worked out by hand (one-answer/shop.ts). Commands that agree can all be wrong: on the day this was written three of them were, in the same way.

import { expect, test } from "bun:test";
import { CASES, RED, Shop, type Case } from "./one-answer/shop.ts";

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
      c.change(shop);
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
