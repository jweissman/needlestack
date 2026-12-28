// NS-966: hs proofs due helps from its first run: what a change reaches runs first, and the rest after it until leaving them out is earned.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { due, dueLines, type Due } from "./proofs-due.ts";
import { known, predictions, run } from "./proofs.ts";

let root: string;
const put = (path: string, text: string) => writeFileSync(join(root, path), text);
const T = 'import { expect, test } from "bun:test";\n';
const SPECS = ["ash.test.ts", "birch.test.ts", "clock.test.ts"];
const ci = process.env.CI;
/** What was told before the rest ran, and how it ended. */
const go = async (o: Parameters<typeof due>[3] = {}): Promise<[Due[], Due]> => {
  await Bun.sleep(5); // what is written before a run is older than it
  const first: Due[] = [];
  return [first, await due(root, SPECS, "r2", { ...o, say: (so) => first.push(so) })];
};
const earned = () => appendFileSync(join(root, ".git/haystack/proofs.ndjson"), `${JSON.stringify({ at: new Date().toISOString(), skipped: 1, wrong: [] })}\n`.repeat(10));

beforeEach(async () => {
  delete process.env.CI; // where hs never leaves a spec out
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-due-")));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  for (const tree of ["ash", "birch"]) {
    put(`${tree}.ts`, `export const rings = () => 3;\n`);
    put(`${tree}.test.ts`, `${T}import { rings } from "./${tree}.ts";\ntest("rings", () => expect(rings()).toBe(3));\n`);
  }
  // It reads something hs cannot see: the environment.
  put("clock.test.ts", `${T}test("ticks", () => expect(process.env.HS_DUE_STOPPED).toBeUndefined());\n`);
  await Bun.sleep(5);
  await run(root, SPECS, "r1");
});
afterEach(() => {
  delete process.env.HS_DUE_STOPPED;
  if (ci !== undefined) process.env.CI = ci;
  rmSync(root, { recursive: true, force: true });
});

test("what a change reaches runs first and is told at once; the rest run after it, and that counts towards leaving them out (NS-966)", async () => {
  put("ash.ts", "export const rings = () => Math.max(3);\n");
  for (const shared of [false, true]) {
    const asked: number[] = [];
    const [first, so] = await go({ shared, inSlot: (n, run) => (asked.push(n), run()) });
    // Each group asks for its own room: a few due specs do not wait for a slot that the rest will need.
    expect(asked).toEqual(shared ? [0, 3] : [1, 2]);
    expect(first).toMatchObject(shared ? [{ due: [] }] : [{ due: ["ash.test.ts"], failed: [], rest: 0 }]);
    expect(so).toMatchObject({ rest: shared ? 3 : 2, failed: [], wrong: [] });
    // The second time nothing had changed, and being right about that earns nothing.
    expect(predictions(root)).toMatchObject({ tested: 1, wrong: [] });
  }
  expect(known(root, SPECS).specs.map((k) => k.state)).toEqual(["proved", "proved", "proved"]);
}, 30_000);

test("a red among them ends it there; once earned, the rest are not run", async () => {
  put("ash.ts", "export const rings = () => 4;\n");
  const [first, so] = await go();
  expect([first, so]).toMatchObject([[], { due: ["ash.test.ts"], failed: ["ash.test.ts"], rest: 0 }]);
  expect(dueLines(so).at(-1)).toBe("  2 passed before, and nothing they read has changed: not run yet");
  put("ash.ts", "export const rings = () => 3;\n// felled\n");
  earned();
  process.env.HS_DUE_STOPPED = "1"; // it would fail, if it were run
  const [, then] = await go();
  expect(then).toMatchObject({ earning: undefined, rest: 0, failed: [] });
  expect(dueLines(then).at(-1)).toContain("nothing they read has changed: not run");
}, 30_000);

test("a wrong lookup is found among the rest, and nothing is left out for 30 days; one a neighbour broke is no wrong lookup", async () => {
  // The birch fails only beside the ash, in one process: it leaves something behind.
  put("ash.test.ts", `${T}test("rings", () => { (globalThis as any).felled = true; });\n`);
  put("birch.test.ts", `${T}test("rings", () => expect((globalThis as any).felled).toBeUndefined());\n`);
  await Bun.sleep(5);
  await run(root, SPECS, "r1");
  put("clock.test.ts", `${T}test("ticks", () => {});\n`);
  const [, beside] = await go({ shared: true, workers: 1 });
  expect(beside).toMatchObject({ rest: 2, failed: [], wrong: [] });

  put("clock.test.ts", `${T}test("ticks", () => expect(process.env.HS_DUE_STOPPED).toBeUndefined());\n`);
  await go();
  process.env.HS_DUE_STOPPED = "1";
  put("birch.test.ts", `${T}test("rings", () => {});\n`);
  earned();
  appendFileSync(join(root, ".git/haystack/proofs.ndjson"), `${JSON.stringify({ at: new Date().toISOString(), skipped: 1, wrong: ["old.test.ts"] })}\n`);
  const [first, so] = await go();
  expect(first).toMatchObject([{ due: ["birch.test.ts"], earning: expect.stringContaining("old.test.ts") }]);
  expect(so).toMatchObject({ failed: ["clock.test.ts"], wrong: ["clock.test.ts"] });
  expect(dueLines(so).at(-1)).toBe("  the lookup was wrong about clock.test.ts: nothing is left out here for 30 days");
  expect(predictions(root).wrong.map((w) => w.spec)).toEqual(["old.test.ts", "clock.test.ts"]);
}, 30_000);
