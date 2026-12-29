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

test("where a person watches, one line counts the seconds, shows the innermost wait, and is gone when it ends (NS-943)", async () => {
  const shown: string[] = [];
  const said: string[] = [];
  const o = { after: 10, write: (l: string) => said.push(l), live: (t: string) => shown.push(t) };
  await phase("the whole", async () => {
    await Bun.sleep(50);
    await phase("a part", () => Bun.sleep(1200), o);
    await Bun.sleep(700);
  }, o);
  expect(shown[0]).toBe("hs: the whole… 0s");
  const part = shown.slice(shown.indexOf("hs: a part… 0s"), shown.indexOf(""));
  expect(part).toContain("hs: a part… 1s");
  expect(part.every((t) => t.startsWith("hs: a part…"))).toBe(true);
  expect(shown.slice(shown.indexOf("") + 1, -1).some((t) => t.startsWith("hs: the whole… "))).toBe(true);
  expect(shown.at(-1)).toBe("");
  expect(said).toHaveLength(2);
  // A part that has not spoken yet leaves the line to the whole.
  shown.length = 0;
  await phase("the whole", () => phase("a short part", () => Bun.sleep(100), { ...o, after: 5000 }), o);
  expect(shown).toEqual(["hs: the whole… 0s", ""]);
  shown.length = 0;
  await phase("quick", () => 1, o);
  await Bun.sleep(30);
  expect(shown).toEqual([]);
});

test("the wait goes on being shown when the one inside it spoke first and ended (NS-989)", async () => {
  const shown: string[] = [];
  const o = (after: number) => ({ after, write: () => {}, live: (t: string) => shown.push(t) });
  await phase("the whole", async () => {
    await phase("a part", () => Bun.sleep(120), o(10));
    await Bun.sleep(700);
  }, o(60));
  expect(shown[0]).toBe("hs: a part… 0s");
  const after = shown.slice(shown.indexOf("") + 1);
  expect(after.filter((t) => t.startsWith("hs: the whole… ")).length).toBeGreaterThanOrEqual(2);
  expect(shown.slice(0, shown.indexOf("")).every((t) => t.startsWith("hs: a part… "))).toBe(true);
  expect(shown.at(-1)).toBe("");
});
