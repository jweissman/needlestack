// NS-1057: the next lane is checked while CI judges the last one, and lands only when both hold.
import { expect, test } from "bun:test";
import { landLanes, saidOf, type Steps } from "../scripts/land-lanes.ts";

function world(o: { red?: string[]; broken?: string[]; takes?: Record<string, string[]>; moves?: boolean; hindered?: string } = {}) {
  const log: string[] = [];
  const lanes = new Set(["a", "b", "c"]);
  let head = "main0";
  const steps: Steps = {
    say: (l) => void log.push(l),
    there: (l) => lanes.has(l),
    head: async () => head,
    hindered: async () => o.hindered,
    async green(sha) {
      log.push(`ci? ${sha}`);
      await Bun.sleep(5);
      log.push(`ci ${sha}`);
      return !o.red?.includes(sha);
    },
    async check(l) {
      log.push(`check ${l} on ${head}`);
      await Bun.sleep(1);
      if (o.moves) head = "moved";
      return !o.broken?.includes(l);
    },
    async land(l) {
      log.push(`land ${l}`);
      for (const x of [l, ...(o.takes?.[l] ?? [])]) lanes.delete(x);
      head = `after-${l}`;
      return true;
    },
  };
  return { log, steps };
}
const landed = (log: string[]) => log.filter((l) => l.startsWith("land "));

test("a lane is checked while CI judges what landed last, and lands after both", async () => {
  const { log, steps } = world();
  expect(await landLanes(["a", "b"], steps)).toBe(true);
  expect(log).toEqual(["ci? main0", "check a on main0", "ci main0", "land a", "ci? after-a", "check b on after-a", "ci after-a", "land b", "ci? after-b", "ci after-b"]);
});

test("nothing lands on a commit whose CI is not green, nor where a lane does not hold or main moved", async () => {
  const red = world({ red: ["after-a"] });
  expect(await landLanes(["a", "b", "c"], red.steps)).toBe(false);
  expect(landed(red.log)).toEqual(["land a"]);
  expect(red.log.at(-1)).toBe("stopped: CI is not green on after-a; b holds, and was not landed");
  for (const o of [{ broken: ["a"] }, { moves: true }, { hindered: "main has uncommitted work" }]) {
    const w = world(o);
    expect(await landLanes(["a", "b"], w.steps)).toBe(false);
    expect(landed(w.log)).toEqual([]);
  }
  expect(await landLanes(["a"], world({ red: ["after-a"] }).steps)).toBe(false);
});

test("a lane the queue took with the one before is passed over; one that never was is refused at once", async () => {
  const { log, steps } = world({ takes: { a: ["b"] } });
  expect(await landLanes(["a", "b", "c"], steps)).toBe(true);
  expect(landed(log)).toEqual(["land a", "land c"]);
  const none = world();
  expect(await landLanes(["a", "z"], none.steps)).toBe(false);
  expect(none.log).toEqual(["stopped: no lane z"]);
});

test("of a command that failed the verdict is said, from its top, and not how it went; without one, the end of that", () => {
  const went = Array.from({ length: 40 }, (_, i) => `step ${i}`).join("\n");
  expect(saidOf("✗ gate land failed\n\n  culprit  a: (fail) it lights\n", went)).toBe("✗ gate land failed\n  culprit  a: (fail) it lights");
  expect(saidOf("", went, 2)).toBe("step 38\nstep 39");
});
