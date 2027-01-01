import { expect, test } from "bun:test";
import { ask, leftOut, QUICK, wrong } from "./ready.ts";

test("a failed check is told by the lines that say what is wrong, each once, and by its last where none does (NS-1101)", () => {
  expect(wrong("  › ratchets\n✗ ratchets: 1 thing no longer holds\n  ✗ printing rose 305 → 308\nat abc\n  ✗ printing rose 305 → 308")).toEqual(["✗ ratchets: 1 thing no longer holds", "  ✗ printing rose 305 → 308"]);
  expect(wrong('<error file="a.ts" line="6" column="1" code="TS1">\nnot used\n<source>')).toEqual(["✗ a.ts:6 not used"]);
  expect(wrong("one\ntwo\nthree", 2)).toEqual(["two", "three"]);
  expect(wrong(Array.from({ length: 12 }, (_, i) => `(fail) t${i}`).join("\n"), 3)).toEqual(["(fail) t0", "(fail) t1", "(fail) t2", "… 9 more"]);
});

test("a check that cannot pass is not called ready", async () => {
  expect(await ask({ name: "x", argv: [process.execPath, "-e", "console.log('✗ no'); process.exit(1)"] }, ".")).toMatchObject({ ok: false, said: expect.stringContaining("✗ no") });
  expect(new Set(QUICK.map((c) => c.name)).size).toBe(QUICK.length);
});

test("what the change reaches and had no time to run is named, also where all that ran passed (NS-1168)", () => {
  const said = "✓ CHECK  x\n  specs    3 run in 20 s\n  left     ? 8 specs did not fit, so 4 promises were not looked at: hs check --changed runs them all\n             a.test.ts\n             … 7 more: --json lists them\n  next     x\n";
  expect(leftOut(said)).toEqual(["not run here: 8 specs did not fit", "a.test.ts", "… 7 more: --json lists them"]);
  expect(leftOut("✓ CHECK  x\n  specs    3 run in 20 s\n")).toEqual([]);
});
