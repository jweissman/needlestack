// NS-1057, NS-1109: lanes are checked as one batch while CI judges what landed last, and land only when both hold.
import { expect, test } from "bun:test";
import { landLanes, saidOf, type Steps } from "../scripts/land-lanes.ts";

function world(o: { unproven?: boolean; red?: string[]; broken?: string[]; moves?: boolean; hindered?: string } = {}) {
  const log: string[] = [];
  let head = "main0";
  const steps: Steps = {
    say: (l) => void log.push(l),
    there: (l) => ["a", "b", "c"].includes(l),
    head: async () => head,
    hindered: async () => o.hindered,
    async green(sha) {
      log.push(`ci? ${sha}`);
      await Bun.sleep(5);
      log.push(`ci ${sha}`);
      return !o.red?.includes(sha);
    },
    async check(lanes) {
      log.push(`check ${lanes.join("+")} on ${head}`);
      await Bun.sleep(1);
      if (o.moves) head = "moved";
      return !lanes.some((l) => o.broken?.includes(l));
    },
    proven: async (lane) => (log.push(`ci on a branch ${lane}`), !o.unproven),
    async land(lanes, mend) {
      log.push(`land ${lanes.join("+")}${mend ? " as a mend" : ""}`);
      head = `after-${lanes.join("+")}`;
      return true;
    },
  };
  return { log, steps };
}
const landed = (log: string[]) => log.filter((l) => l.startsWith("land "));

test("lanes are checked as one while CI judges what landed last, and land together after both (NS-1109)", async () => {
  const { log, steps } = world();
  expect(await landLanes(["a", "b"], steps)).toBe(true);
  expect(log).toEqual(["ci? main0", "check a+b on main0", "ci main0", "land a+b", "ci? after-a+b", "ci after-a+b"]);
});

test("nothing lands on a commit whose CI is not green, nor where one lane does not hold, main moved, or a lane is not there", async () => {
  const red = world({ red: ["main0"] });
  expect(await landLanes(["a", "b"], red.steps)).toBe(false);
  expect(red.log.at(-1)).toBe("stopped: CI is not green on main0; a, b would hold, and did not land (--mend, where it is what mends that)");
  for (const o of [{ red: ["main0"] }, { broken: ["b"] }, { moves: true }, { hindered: "main has uncommitted work" }]) {
    const w = world(o);
    expect(await landLanes(["a", "b"], w.steps)).toBe(false);
    expect(landed(w.log)).toEqual([]);
  }
  const none = world();
  expect(await landLanes(["a", "z"], none.steps)).toBe(false);
  expect(none.log).toEqual(["stopped: no lane z"]);
});

test("what mends a red main lands once CI holds for it on a branch of its own, and never on a green main or beside another", async () => {
  const mended = world({ red: ["main0"] });
  expect(await landLanes(["a"], mended.steps, true)).toBe(true);
  expect(mended.log.slice(-4)).toEqual(["ci on a branch a", "land a as a mend", "ci? after-a", "ci after-a"]);
  for (const [o, lanes] of [[{ red: ["main0"], unproven: true }, ["a"]], [{}, ["a"]], [{ red: ["main0"] }, ["a", "b"]], [{ red: ["main0"], broken: ["a"] }, ["a"]]] as const) {
    const w = world({ ...o, red: [...("red" in o ? o.red : [])], broken: [...("broken" in o ? o.broken : [])] });
    expect(await landLanes(lanes, w.steps, true)).toBe(false);
    expect(w.log.filter((l) => l.startsWith("land"))).toEqual([]);
  }
});

test("a commit that landed and that CI then refuses is no success", async () => {
  const w = world({ red: ["after-a"] });
  expect(await landLanes(["a"], w.steps)).toBe(false);
  expect(w.log.at(-1)).toBe("stopped: everything landed, and CI is not green on after-a");
});

test("of a command that failed the verdict is said, from its top, and not how it went; without one, the end of that", () => {
  const went = Array.from({ length: 40 }, (_, i) => `step ${i}`).join("\n");
  expect(saidOf("✗ gate land failed\n\n  culprit  a: (fail) it lights\n", went)).toBe("✗ gate land failed\n  culprit  a: (fail) it lights");
  expect(saidOf("", went, 2)).toBe("step 38\nstep 39");
});
