// NS-1144: a rule that holds says over how many things, so that one that looked at nothing does not read as one that found nothing wrong.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { overWords } from "./evidence.ts";
import { runGate } from "./gate.ts";
import { memoScope } from "./gitmemo.ts";
import { loadHandlers } from "./handlers.ts";
import { collecting } from "./observation.ts";
import type { RunContext } from "./run-context.ts";
import { testsPassed } from "./their-fails.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const repo = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "hs-over-"));
  made.push(root);
  for (const [f, text] of Object.entries(files)) (mkdirSync(dirname(join(root, f)), { recursive: true }), writeFileSync(join(root, f), text));
  for (const a of [["init", "-q"], ["add", "-A"], ["-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-qm", "x"]]) Bun.spawnSync(["git", ...a], { cwd: root });
  return root;
};
const overs = async (root: string) => {
  await loadHandlers();
  const config = await readHaystackConfig(root);
  const ctx = collecting({ root, config, revision: "r", runner: "local:test" } as unknown as RunContext);
  const g = await memoScope(() => runGate(ctx, "land", { keep: false }));
  return Object.fromEntries(g.evidence.verdicts.map((v) => [v.rule, [v.outcome, v.over && overWords(v.over)]]));
};
const SETTINGS = (requires: string[]) => `[register]\nsources = ["docs/register.md"]\n\n[pin.two]\ncommand = "true"\n\n[pin.three]\ncommand = "true"\n\n[support.test]\ncommand = "echo ' 12 pass'; echo ' 0 fail'"\n\n[support.build]\ncommand = "true"\n\n[gate.land]\nrequires = ${JSON.stringify(requires)}\n`;
const REGISTER = "# Register\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n| T-1 | a | defect | closed | P0 |\n| T-2 | b | defect | open | P2 |\n";

test("each rule of a gate that holds says what it is over: pins, items, the tests its runner says passed, or the one command", async () => {
  const rules = ["lint", "pins", "ratchets", "boundaries", "register: no open P0", "repo:test", "repo:build"];
  const root = repo({ ".haystack": SETTINGS(rules), "docs/register.md": REGISTER });
  expect(await overs(root)).toEqual({
    lint: ["holds", "2 items"], pins: ["holds", "2 pins"], ratchets: ["holds", "0 ratchets"], boundaries: ["holds", "0 boundaries"],
    "register: no open P0": ["holds", "2 items"], "repo:test": ["holds", "12 tests"], "repo:build": ["holds", "1 command"],
  });
});

test("no pin at all holds as `pins`, which says so, and is not known as `pins:ran`, which claims that something ran", async () => {
  const root = repo({ ".haystack": SETTINGS(["pins", "pins:ran"]).replace(/\[pin[\s\S]*?\n\n/g, ""), "docs/register.md": REGISTER });
  expect(await overs(root)).toEqual({ pins: ["holds", "0 pins"], "pins:ran": ["unknown", "0 pins"] });
  const said = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "gate", "land"], { env: { ...process.env, HAYSTACK_TELEMETRY: "off" } }).stdout.toString();
  expect(said).toContain("✓ held: pins (over no pin)");
});

test("how many tests passed is read in the words of each runner, added up where there are several, and is no number where none is known", () => {
  const says: [string, number | undefined][] = [
    [" 2406 pass\n 0 fail\nRan 2406 tests across 400 files. [190.00s]", 2406],
    ["===== 1 failed, 112 passed, 2 skipped in 0.12s =====", 112],
    ["12 passed in 0.03s", 12],
    ["test result: ok. 30 passed; 0 failed; 0 ignored\ntest result: ok. 2 passed; 0 failed; 1 ignored", 32],
    ["test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 4 filtered out", 0],
    ["ℹ tests 3\nℹ pass 3\nℹ fail 0", 3],
    ["# tests 3\n# pass 3", 3],
    ["Test Suites: 2 passed, 2 total\nTests:       7 passed, 7 total", 7],
    ["      Tests  \x1b[1m\x1b[32m14 passed\x1b[39m\x1b[22m (14)", 14],
    ["Ran 5 tests in 0.001s\n\nOK", 5],
    ["8 examples, 0 failures, 1 pending", 8],
    ["built in 2s\nwe pass 3 things", undefined],
  ];
  for (const [text, n] of says) expect({ text, n: testsPassed(text.split("\n")) }).toEqual({ text, n });
});
