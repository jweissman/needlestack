// NS-1007: what one reading remembers is its own. Two side by side in one process do not end each other's, and none is left open.
import { expect, test } from "bun:test";
import { collectDeps, dependOn, memoized, memoScope, memoUntilRun, prefetch, ranSomething, snap, snapshotScope } from "./gitmemo.ts";

const later = () => { const { promise, resolve } = Promise.withResolvers<void>(); return { done: promise, go: resolve }; };

for (const [name, open, keep] of [["memoScope", memoScope, memoized], ["snapshotScope", snapshotScope, snap]] as const)
  test(`${name}: a reading that ends first takes nothing from one that goes on, and nothing is remembered after both`, async () => {
    let asked = 0;
    const ask = () => keep("/r", "status", () => ++asked);
    const [first, second] = [later(), later()];
    const a = open(async () => { const was = ask(); await first.done; return [was, ask()]; });
    const b = open(async () => { const was = ask(); await second.done; return [was, ask()]; });
    first.go();
    expect(await a).toEqual([1, 1]);
    second.go();
    expect(await b).toEqual([2, 2]);
    // Left open, it would give this answer for as long as the process lives.
    expect([ask(), ask()]).toEqual([3, 4]);
  });

test("a reading inside another shares what that one remembers", async () => {
  let asked = 0;
  const ask = () => memoized("/r", "head", () => ++asked);
  expect(await memoScope(async () => [ask(), await memoScope(async () => ask()), ...(await Promise.all([memoScope(async () => ask()), memoScope(async () => ask())])), ask()])).toEqual([1, 1, 1, 1, 1]);
});

test("a run makes its own command forget, and no other", async () => {
  let asked = 0;
  const ask = () => memoized("/r", "status", () => ++asked);
  const gate = later();
  const other = memoUntilRun(async () => { const was = ask(); await gate.done; return [was, ask()]; });
  expect(await memoUntilRun(async () => { const was = ask(); await Bun.sleep(1); ranSomething(); return [was, ask()]; })).toEqual([2, 3]);
  gate.go();
  expect(await other).toEqual([1, 1]);
});

test("the files two readings depend on are told apart, and one inside another's are also the outer's", async () => {
  const gate = later();
  const a = collectDeps(async () => { dependOn("/a1"); await gate.done; dependOn("/a2"); });
  const b = collectDeps(async () => { dependOn("/b1"); await collectDeps(async () => dependOn("/b2")); gate.go(); await a; dependOn("/b3"); });
  expect([(await a).deps, (await b).deps]).toEqual([["/a1", "/a2"], ["/b1", "/b2", "/b3"]]);
});

test("git is asked for the reading that wanted it, though another opened since", async () => {
  const root = import.meta.dir;
  const job = { top: { args: ["rev-parse", "--show-prefix"], parse: (s: string) => s.trim() } };
  const own = () => memoScope(async () => { await prefetch(root, job); return memoized(root, "top", () => "asked again"); });
  expect(await Promise.all([own(), own()])).toEqual(["apps/haystack/src/", "apps/haystack/src/"]);
});
