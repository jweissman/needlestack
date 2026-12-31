import { expect, test } from "bun:test";
import { judged, type Soaked } from "./audit.ts";

const run = (compared: number, wrong: number): Soaked => ({ what: "it", code: wrong ? 1 : 0, last: `${wrong ? "✗" : "✓"} ${compared} answers compared, ${wrong} wrong · 3 left to the asker · 9 changes · seed 1`, all: "" });

test("an audit holds where the seeing runs compared answers and found none wrong, and the blind one was caught (NS-1150)", () => {
  expect(judged([run(600, 0), run(400, 0)], run(120, 10)).ok).toBe(true);
  expect(judged([run(600, 0), run(400, 1)], run(120, 10)).ok).toBe(false);
  expect(judged([run(600, 0), run(0, 0)], run(120, 10)).ok).toBe(false); // nothing was compared
  expect(judged([run(600, 0), run(400, 0)], run(120, 0)).ok).toBe(false); // it would not have been seen
  expect(judged([{ ...run(600, 0), code: 2, last: "" }], run(120, 10)).ok).toBe(false); // it could not start
});
