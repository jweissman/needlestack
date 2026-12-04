import { expect, test } from "bun:test";
import { phase } from "./phase.ts";

test("a phase speaks only when it runs long, and then says how long; a quick one says nothing", async () => {
  const said: string[] = [];
  const write = (l: string) => said.push(l);
  expect(await phase("quick", () => 1, { after: 50, write })).toBe(1);
  expect(said).toEqual([]);
  await phase("reading history", () => Bun.sleep(120), { after: 30, write });
  expect(said[0]).toBe("hs: reading history…");
  expect(said[1]).toMatch(/^hs: reading history: 0\.\ds$/);
  // A failure still closes the phase.
  said.length = 0;
  await expect(phase("failing", async () => { await Bun.sleep(60); throw new Error("no"); }, { after: 10, write })).rejects.toThrow("no");
  expect(said).toHaveLength(2);
});
