// A check that was never seen to fail shows nothing (NS-1152). Each kind of rule a gate can ask for holds in one small repository, and has here the changes under
// which it must not: one that makes it wrong, and where it runs a command, one that keeps the command from running. A new kind without one fails the first test.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { ruleKinds, runGate } from "./gate.ts";
import { memoScope } from "./gitmemo.ts";
import { loadHandlers } from "./handlers.ts";
import { collecting } from "./observation.ts";
import type { RunContext } from "./run-context.ts";

const trial = (daysAgo: number, score: number) =>
  `${JSON.stringify({ regime: "adopt", at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(), revision: "r", profile: "local", score, minutes: 1, criteria: [], commands: [], said: "" })}\n`;
const FILES: Record<string, string> = {
  "docs/bugs.md": "# Bugs\n\n| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| A-1 | one | defect | open | P2 | sums |\n| A-2 | two | requirement | closed | P2 | sums |\n",
  "docs/atlas.md": "# Atlas\n\n## Shop\n\n- `sums` Adding up\n  - pin: adds two → src/sum.test.ts › `adds two`\n",
  "src/sum.test.ts": 'import { expect, test } from "bun:test";\ntest("adds two", () => {\n  expect(1).toBe(1);\n});\n',
  "src/core/a.ts": "export const a = 1;\n",
  "src/ui/b.ts": 'import { a } from "../core/a";\nexport const b = a;\n',
  "ratchets/lines.json": '{ "value": 1 }\n',
  "ratchets/layers.json": '{ "violations": [], "knot": {} }\n',
  "says/two": "2\n",
  "says/ok": "ok\n",
  "docs/cold/adopt/1.json": trial(3, 0.9),
  "docs/cold/adopt/2.json": trial(2, 0.9),
  "docs/cold/adopt/3.json": trial(1, 0.9),
  ".haystack": `[register]
sources = ["docs/bugs.md"]
[atlas]
source = "docs/atlas.md"
[pin.two]
command = "grep -q 2 says/two"
[ratchet.lines]
command = "grep -c export src/core/a.ts"
compare = "nonincreasing"
baseline = "ratchets/lines.json"
[measure.two]
command = "cat says/two"
[support.ok]
command = "grep ok says/ok"
permissions = ["repository:read"]
[cold.adopt]
prompt = "p"
criteria = ["file docs/atlas.md"]
[boundary.layers]
modules = { core = "src/core/**", ui = "src/ui/**" }
allow = { core = [], ui = ["core"] }
baseline = "ratchets/layers.json"
[gate.all]
requires = []
`,
};

type Change = Record<string, (was: string) => string | undefined>;
const swap = (from: string, to: string) => (was: string) => {
  if (!was.includes(from)) throw new Error(`no ${from} to change`);
  return was.replace(from, to);
};
const gone = () => undefined;
const unnamed: Change = { "src/sum.test.ts": swap("adds two", "adds three") };
const longer: Change = { "src/core/a.ts": (was) => `${was}export const more = 2;\n` };
const upward: Change = { "src/core/a.ts": (was) => `import { b } from "../ui/b";${was}` };
/** By kind: the rule as a gate asks for it, the changes under which it must not hold, and `where` it holds if not in the repository as it is. */
const BREAKERS: Record<string, { rule: string; changes: Record<string, Change>; where?: Record<string, string> } | { never: string }> = {
  lint: { rule: "lint", changes: { "an id twice": { "docs/bugs.md": (was) => `${was}| A-1 | again | defect | open | P2 | sums |\n` } } },
  "lint:strict": { rule: "lint:strict", changes: { "an open item in no capability": { "docs/bugs.md": swap("| P2 | sums |\n| A-2", "| P2 | |\n| A-2") } } },
  pins: { rule: "pins", changes: { "its test renamed": unnamed, "its command fails": { "says/two": () => "3\n" } } },
  "pins:ran": {
    rule: "pins:ran",
    where: { "docs/atlas.md": "# Atlas\n\n## Shop\n\n- `sums` Adding up\n" }, // a test that is only there was not run
    changes: { "its command fails": { "says/two": () => "3\n" }, "a promise whose test never ran": { "docs/atlas.md": () => FILES["docs/atlas.md"]! } },
  },
  ratchets: { rule: "ratchets", changes: { "a number that got worse": longer, "its command fails": { "src/core/a.ts": gone }, "its baseline lost": { "ratchets/lines.json": gone } } },
  boundaries: { rule: "boundaries", changes: { "an import that is not allowed": upward } },
  "pin:": { rule: "pin: two", changes: { "its command fails": { "says/two": () => "3\n" } } },
  "ratchet:": { rule: "ratchet: lines", changes: { "a number that got worse": longer, "its command fails": { "src/core/a.ts": gone } } },
  "boundary:": { rule: "boundary: layers", changes: { "an import that is not allowed": upward } },
  "measure:": { rule: "measure: two <= 2", changes: { "over its bound": { "says/two": () => "3\n" }, "no number": { "says/two": () => "two\n" }, "its command fails": { "says/two": gone } } },
  "register:": { rule: "register: no open P0", changes: { "an open P0": { "docs/bugs.md": swap("open | P2", "open | P0") }, "a register not wholly read": { "docs/bugs.md": swap("| A-2 |", "\n| A-2 |") } } },
  "repo:": { rule: "repo:ok", changes: { "its command fails": { "says/ok": () => "no\n" }, "its file is gone": { "says/ok": gone } } },
  cold: { rule: "cold >= 0.8", changes: { "two worse trials": { "docs/cold/adopt/2.json": () => trial(2, 0.2), "docs/cold/adopt/3.json": () => trial(1, 0.2) }, "one trial too few": { "docs/cold/adopt/1.json": gone } } },
  readiness: { rule: "readiness >= 100", changes: { "a promise that is not kept": unnamed } },
  health: { never: "the score is gone: it fails whatever the repository holds (NS-764)" },
};

let root = "";
const put = (f: string, text?: string) => (text === undefined ? rmSync(join(root, f)) : (mkdirSync(dirname(join(root, f)), { recursive: true }), writeFileSync(join(root, f), text)));
beforeAll(async () => {
  await loadHandlers();
  root = mkdtempSync(join(tmpdir(), "hs-breakers-"));
  for (const [f, text] of Object.entries(FILES)) put(f, text);
  for (const argv of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "all"]]) Bun.spawnSync(["git", ...argv], { cwd: root });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const judged = (rules: string[]) =>
  memoScope(async () => {
    const config = await readHaystackConfig(root);
    config.gate!.all!.requires = rules;
    const ctx = collecting<RunContext>({ root, runner: "test", revision: "abc1234", config, fresh: true });
    return Object.fromEntries((await runGate(ctx, "all", { keep: false })).requirements.map((r) => [r.requirement, r.outcome === "holds" ? "holds" : `${r.outcome}: ${r.detail.join("; ")}`]));
  });

test("every kind of rule a gate can ask for has a change under which it must fail", () => {
  expect(Object.keys(BREAKERS).sort()).toEqual(ruleKinds().sort());
});

test("each of them holds in a sound repository, does not under any of its changes, and holds again when the change is undone", async () => {
  const broken = Object.values(BREAKERS).flatMap((b) => ("never" in b ? [] : [b]));
  const stillHolds: string[] = [];
  const notSound: string[] = [];
  const ask = async (rule: string) => (await judged([rule]).catch((e: Error) => ({ [rule]: e.message })))[rule];
  for (const { rule, changes, where = {} } of broken) {
    const sound: Record<string, string> = { ...FILES, ...where };
    for (const f of Object.keys(where)) put(f, sound[f]);
    for (const [what, change] of Object.entries(changes)) {
      const before = await ask(rule);
      if (before !== "holds") notSound.push(`${rule}, before ${what}: ${before}`);
      for (const [f, to] of Object.entries(change)) put(f, to(sound[f]!));
      if ((await ask(rule)) === "holds") stillHolds.push(`${rule}: ${what}`);
      for (const f of Object.keys(change)) put(f, sound[f]);
    }
    const after = await ask(rule);
    if (after !== "holds") notSound.push(`${rule}, when all is undone: ${after}`);
    for (const f of Object.keys(where)) put(f, FILES[f]);
  }
  expect(await ask("health >= 1")).toStartWith("fails"); // the one that never holds
  expect({ stillHolds, notSound }).toEqual({ stillHolds: [], notSound: [] });
}, 60_000);
