import { expect, test } from "bun:test";
import { quickest, seedSaid } from "./proofs-audit.ts";

test("proved is true where what is called so passed and something broken was seen; one failure is wrong, and a seed that broke nothing shows nothing (NS-1166)", () => {
  const said = (passed: number, failed: number, due: number) => seedSaid(`  a.ts f: 2 more due\n40 specs called proved: ${passed} tests passed, ${failed} failed. Those called due: ${due} failed. (seed 1)\n`);
  expect([said(300, 0, 4), said(299, 1, 4), said(300, 0, 0), said(0, 0, 4), seedSaid("")]).toEqual(["holds", "wrong", "nothing", "nothing", "nothing"]);
});

test("the quickest specs are recorded, each under two seconds, for as long as was asked", () => {
  expect(quickest({ "c.ts": 900, "a.ts": 100, "slow.ts": 2_500, "b.ts": 500 }, 1)).toEqual(["a.ts", "b.ts"]);
});
