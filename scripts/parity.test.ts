import { expect, test } from "bun:test";
import { pooled } from "./parity.ts";

test("pooled keeps the order, never runs more than it may at once, and a failure ends it after what is running has ended", async () => {
  let now = 0;
  let most = 0;
  let ended = 0;
  const work = (fail?: number) => async (n: number) => {
    most = Math.max(most, ++now);
    await Bun.sleep(n % 3);
    now--;
    ended++;
    if (n === fail) throw new Error(`no ${n}`);
    return n * 2;
  };
  const all = Array.from({ length: 20 }, (_, i) => i);
  expect(await pooled(all, 4, work())).toEqual(all.map((n) => n * 2));
  expect(most).toBe(4);
  ended = 0;
  await expect(pooled(all, 4, work(5))).rejects.toThrow("no 5");
  expect(now).toBe(0);
  expect(ended).toBeLessThan(20);
  expect(await pooled([], 4, work())).toEqual([]);
});
