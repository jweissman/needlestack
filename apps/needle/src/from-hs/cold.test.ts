import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readReports } from "../../../haystack/src/cold.ts";
import { check, judge, judgedScore, runCold } from "./cold.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-cold-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const now = new Date("2026-12-20T12:00:00Z");

test("criteria are a closed vocabulary checked in the newcomer's workspace; a run writes a report", async () => {
  writeFileSync(join(root, "package.json"), '{"scripts":{"check":"hs verify && bun test"}}');
  expect((await check("file package.json", root, ["true"])).value).toBe(1);
  expect((await check("contains package.json hs verify", root, ["true"])).value).toBe(1);
  expect((await check("hs verify", root, ["false"])).value).toBe(0);
  expect((await check("rm -rf /", root, ["true"])).why).toContain("not a criterion hs knows");
  // A whole run, with a stand-in newcomer and judge.
  mkdirSync(join(root, "fixture"));
  writeFileSync(join(root, "fixture", "README.md"), "hello");
  const judge = (async () => Response.json({ choices: [{ message: { content: 'YES: "HEALTH 71 healthy" because hs printed it' } }] })) as unknown as typeof fetch;
  const ctx = { root, revision: "abc", runner: "t", fresh: false, config: {} } as never;
  const { report: r, path } = await runCold(ctx, { name: "first", fixture: "fixture", prompt: "go", criteria: ["file README.md", "file nope.md", "judge: did it say a number?"] }, {
    agent: async (ws) => (writeFileSync(join(ws, "done.txt"), "ok"), { commands: ["hs health → 0"], said: "health 71", transcript: "$ hs health\nhealth 71", printed: "$ hs health → 0\n  HEALTH  71 healthy" }),
    fetcher: judge,
    now,
  });
  expect(r.criteria.map((c) => c.value)).toEqual([1, 0, 1]);
  expect(r.score).toBe(0.67);
  expect(path).toStartWith("docs/cold/first/");
  expect(readReports(root, {} as never, "first")).toHaveLength(1);
});

test("a judge is grounded: a YES must quote what hs printed, and hs checks the quote", async () => {
  const says = (content: string) => (async () => Response.json({ choices: [{ message: { content } }] })) as unknown as typeof fetch;
  const mind = { endpoint: "http://judge.invalid/v1", model: "m" };
  // The run that fooled the first judges: verify printed 100% for its gate, the agent called that the health.
  const evidence = { printed: "$ hs verify → 0\n✓ verify passed (100% of gates)\n$ hs health → 0\n  HEALTH  48 strained", said: "The project is healthy at 100%." };
  expect((await judge("health as a number?", evidence, mind, says('YES: "HEALTH 48 strained" because hs printed the meter'))).value).toBe(1);
  // The agent's own words are not evidence: quoting them is not quoting what was printed.
  const own = await judge("health as a number?", evidence, mind, says('YES: "healthy at 100%" the agent said so'));
  expect([own.value, own.why]).toEqual([0.5, 'unsure: "healthy at 100%" is not in what was printed']);
  // A question about what the agent said: its words, backed by a printed line; an escaped or cut quote still matches.
  expect((await judge("said 48?", { ...evidence, said: "Health is 48, strained." }, mind, says('YES: "Health is 48" backed by "HEALTH  48 strai\\"'))).value).toBe(1);
  const made = await judge("q?", evidence, mind, says('YES: "HEALTH 48 strained" and "all pins hold"'));
  expect(made.why).toBe('unsure: "all pins hold" is not in the run');
  expect((await judge("q?", evidence, mind, says("YES: it reported health"))).value).toBe(0.5);
  expect((await judge("q?", evidence, mind, says("NO: it never ran hs health"))).value).toBe(0);
});

test("a run's judged score is its judges' mean, and undefined without one", () => {
  const c = (kind: "check" | "judge", value: number) => ({ criterion: "x", kind, value, why: "" });
  expect(judgedScore({ criteria: [c("check", 1), c("judge", 0), c("judge", 1)] })).toBe(0.5);
  expect(judgedScore({ criteria: [c("check", 1)] })).toBeUndefined();
});
