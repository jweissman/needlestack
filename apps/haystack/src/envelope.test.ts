import { expect, test } from "bun:test";
import { enveloped, takeTold, tell } from "./envelope.ts";

const E = { report: "kanban", about: ["shop"], at: { revision: "abc1234" } };

test("the envelope goes in front of an answer's own keys, and an array becomes its rows, whichever way it is printed (NS-845)", () => {
  for (const space of [undefined, 2]) {
    const s = (v: unknown) => JSON.stringify(v, null, space);
    for (const v of [{ a: 1, b: { c: ["x\ny"] } }, { a: "[" }]) expect(enveloped(s(v), E)).toBe(s({ hs: E, ...v }));
    for (const v of [[{ a: 1 }, 2], [[]]]) expect(enveloped(s(v), E)).toBe(s({ hs: E, rows: v }));
  }
  expect(JSON.parse(enveloped("{}", E))).toEqual({ hs: E });
  expect(JSON.parse(enveloped("[]", E))).toEqual({ hs: E, rows: [] });
  for (const other of ["null", '"a word"', "12"]) expect(enveloped(other, E)).toBe(other);
});

test("what a command told is said once", () => {
  tell({ verdict: "holds" });
  tell({ next: [{ command: "hs next" }] });
  expect(takeTold()).toEqual({ verdict: "holds", next: [{ command: "hs next" }] });
  expect(takeTold()).toEqual({});
});
