// The parts of a landing that need no repository (NS-869): which lanes a bisection blames, what a landing closes, and how it ends.

import { expect, test } from "bun:test";
import { closures, type Found } from "./land-batch.ts";
import { bisect } from "./land-judge.ts";
import { statusOf } from "./land.ts";

/** Bisects `n` lanes whose gate passes where `holds` says so; what is good, who is blamed, and every set that was tried. */
async function found(n: number, holds: (cs: number[]) => boolean) {
  const [blamed, tried]: [number[], number[][]] = [[], []];
  const trial = async (cs: number[]) => (tried.push(cs), { passed: holds(cs) });
  const good = await bisect(Array.from({ length: n }, (_, i) => i), { passed: false }, trial, (c) => void blamed.push(c));
  return { good, blamed: blamed.sort((a, b) => a - b), tried };
}

test("a bisection blames every lane that fails by itself and no other, for each way up to six can fail", async () => {
  for (let n = 1; n <= 6; n++)
    for (let bad = 1; bad < 2 ** n; bad++) {
      const fails = (i: number) => !!(bad & (1 << i));
      const all = Array.from({ length: n }, (_, i) => i);
      const r = await found(n, (cs) => !cs.some(fails));
      expect([n, bad, r.blamed, r.good]).toEqual([n, bad, all.filter(fails), all.filter((i) => !fails(i))]);
    }
});

test("where lanes fail only together, what is called good is a set that passed, and one lane is left out", async () => {
  for (let a = 0; a < 6; a++)
    for (let b = a + 1; b < 6; b++) {
      const holds = (cs: number[]) => !(cs.includes(a) && cs.includes(b));
      const r = await found(6, holds);
      expect(r.blamed).toHaveLength(1);
      expect([a, b]).toContain(r.blamed[0]!);
      // What lands is exactly what was last seen to pass.
      expect(r.tried.filter(holds).at(-1)).toEqual(r.good);
    }
});

test("a lane that does not apply without the others is left out with no failure to name", async () => {
  const without = async (missing: string) => {
    const blamed: [string, unknown][] = [];
    const good = await bisect(["a", "b"], { passed: false as boolean }, async (cs) => (cs.includes(missing) ? undefined : { passed: true }), (c, why) => void blamed.push([c, why]));
    return { good, blamed };
  };
  // b is what is left of the set that failed: that failure is its own.
  expect(await without("b")).toEqual({ good: ["a"], blamed: [["b", { passed: false }]] });
  expect(await without("a")).toEqual({ good: ["b"], blamed: [["a", undefined]] });
});

test("a landing closes its lanes' items and the ids their commits lead with, and says which it leaves", () => {
  const items = [["A-1", "open"], ["A-2", "open"], ["A-3", "closed"], ["A-4", "held"]].map(([id, state]) => ({ id: id!, state: state! }));
  const of = (item: string | undefined, ...subjects: string[]) => closures([{ name: "lane", item, subjects }], items, new Set(["A"]));
  expect(of("A-1", "say what it does")).toEqual({ ids: ["A-1"], warnings: [] });
  expect(of("A-1", "Toward A-1: a first part")).toEqual({ ids: [], warnings: ["A-1 stays open: its commits name it only in passing, none leads with it"] });
  expect(of(undefined, "A-2, A-4: both", "A-3: closed already", "A-9: not in the register")).toEqual({ ids: ["A-2", "A-4"], warnings: ["A-9"] });
  expect(of("A-1", "A-1: one", "A-1: two").ids).toEqual(["A-1"]);
});

test("a landing ends by what stopped it first", () => {
  const f = { leaseRefusals: [], refusals: [] } as unknown as Found;
  const gate = (passed: boolean) => ({ passed }) as Found["gate"];
  const change = (accepted: boolean) => ({ loosened: ["pins"], ...(accepted ? { accepted: { by: "ana", at: "" } } : {}) }) as Found["change"];
  const reverts = { files: ["a.ts"], days: 3 };
  const ends = (over: Partial<Found>, dryRun = false) => statusOf({ ...f, ...over }, { dryRun });
  expect(ends({})).toBe("nothing-to-land");
  expect(ends({ prepared: { line: "", ms: 0, ok: false }, leaseRefusals: ["x"] })).toBe("setup-failed");
  expect(ends({ leaseRefusals: ["x"], refusals: ["y"] })).toBe("lease-refused");
  expect(ends({ change: change(false), refusals: ["the batch deletes 1 file"] })).toBe("config-refused");
  expect(ends({ refusals: ["the batch deletes 1 file"] })).toBe("reverts-refused");
  expect(ends({ refusals: ["a commit says nothing"] })).toBe("refused");
  expect(ends({ gate: gate(false), change: change(false) })).toBe("gate-failed");
  expect(ends({ gate: gate(true), change: change(false) })).toBe("config-refused");
  expect(ends({ gate: gate(true), change: change(true), reverts })).toBe("reverts-refused");
  expect(ends({ gate: gate(true), change: change(true), reverts: { ...reverts, allowed: { reason: "r" } } })).toBe("landed");
  expect(ends({ gate: gate(true) }, true)).toBe("dry-run");
  expect(ends({ clear: true }, true)).toBe("ungated");
  expect(ends({ clear: true, leaseRefusals: ["x"] }, true)).toBe("lease-refused");
});
