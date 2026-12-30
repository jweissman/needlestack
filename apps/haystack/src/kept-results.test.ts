// One question reads a provider's kept result once, and sees a new one that is written while it is being answered.
import { afterAll, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { memoScope, snapshotScope } from "./gitmemo.ts";
import type { Atlas } from "./atlas.ts";
import { acceptedResults, attemptPath, judgeProviders, lastAttempt, providerSavedPath, publishAccepted, type ProviderOutput, type ProviderResult } from "./providers.ts";
import { readRegister } from "./register.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-kept-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const result = (revision: string): ProviderResult => ({ provider: "p", revision, at: "2026-12-30T00:00:00Z", pins: [], faults: [], proofs: {} });
const attempt = (revision: string) => {
  const path = attemptPath(providerSavedPath(root, "p"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(result(revision)));
};

test("a kept result is parsed once for one question, and a newer one is not missed", async () => {
  Bun.spawnSync(["git", "init", "-q", root]);
  attempt("aaaaaaa");
  publishAccepted(root, [result("aaaaaaa")]);
  await memoScope(async () => {
    const parse = spyOn(JSON, "parse");
    const whole = () => parse.mock.calls.filter(([text]) => String(text).startsWith('{"provider":"p"')).length;
    try {
      for (let i = 0; i < 5; i++) expect([lastAttempt(root, "p")?.revision, acceptedResults(root).get("p")?.revision]).toEqual(["aaaaaaa", "aaaaaaa"]);
      expect(whole()).toBe(2);
    } finally {
      parse.mockRestore();
    }
    attempt("bbbbbbbbb");
    publishAccepted(root, [result("bbbbbbbbb")]);
    expect([lastAttempt(root, "p")?.revision, acceptedResults(root).get("p")?.revision]).toEqual(["bbbbbbbbb", "bbbbbbbbb"]);
  });
});

test("a run that is reused and says what is kept is not written again; one that ran, or says something else, is", () => {
  const atlas = { roots: [] } as unknown as Atlas;
  const text = (what: string) => JSON.stringify({ schema: 1, revision: "ccccccc", items: [{ id: "A-1", what, state: "open" }] });
  const judge = (o: Partial<ProviderOutput>) => judgeProviders(root, [{ name: "p", text: text("one"), failed: "", input: "k1", ...o }], "ccccccc", atlas, new Set(), {}, false)[0]!;
  const kept = () => readFileSync(attemptPath(providerSavedPath(root, "p")), "utf8");
  expect(judge({}).faults).toEqual([]);
  const first = kept();
  Bun.sleepSync(3); // a later time would be written
  judge({ reused: "same inputs" });
  expect(kept()).toBe(first);
  judge({});
  expect(kept()).not.toBe(first);
  judge({ reused: "same inputs", text: text("two") });
  expect(JSON.parse(kept()).items[0].what).toBe("two");
  judge({ reused: "same inputs", text: text("two"), input: "k2" });
  expect(JSON.parse(kept()).input).toBe("k2");
});

test("a register read before a provider ran is read again after it, within one question", async () => {
  const atlas = { roots: [] } as unknown as Atlas;
  const run = (id: string) => judgeProviders(root, [{ name: "p", text: JSON.stringify({ schema: 1, revision: "ddddddd", items: [{ id, what: "x", state: "open" }] }), failed: "", input: id }], "ddddddd", atlas, new Set());
  const ids = async () => (await readRegister(root, { sources: ["provider:p"] })).items.map((i) => i.id);
  run("A-1");
  await snapshotScope(async () => {
    expect(await ids()).toEqual(["A-1"]);
    run("A-2");
    expect(await ids()).toEqual(["A-2"]);
  });
});
