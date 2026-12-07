import { expect, test } from "bun:test";
import { assess, renderAssessment, type Promise_, type Run } from "./assess.ts";

// NS-321: four questions about a change, from the changed files, the promises, the import graph and recorded runs.

const promises: Promise_[] = [
  { id: "parse/empty", claim: "the parser accepts empty input", capability: "parse", proofs: [{ file: "test/parse.test.ts", test: "empty" }] },
  { id: "config/unknown-keys", claim: "unknown configuration keys are rejected", capability: "config", proofs: [{ file: "test/config.test.ts", test: "unknown" }] },
  { id: "format/comments", claim: "comments survive formatting", capability: "format", proofs: [{ file: "spec/format.kyr", test: "comments" }], provider: { name: "kyrie", revision: "r2", holds: true } },
  { id: "render/colour", claim: "colours render", capability: "render", proofs: [{ file: "test/render.test.ts", test: "colour" }] },
];
const graph = new Map([
  ["test/parse.test.ts", ["src/parse.ts"]],
  ["test/config.test.ts", ["src/config.ts"]],
  ["src/config.ts", ["src/util.ts"]],
  ["test/render.test.ts", ["src/render.ts"]],
]);
const runs: Record<string, Run> = {
  "test/parse.test.ts empty": { holds: true, revision: "r2", at: "2026-12-07T10:00:00Z" },
  "test/config.test.ts unknown": { holds: true, revision: "r1", at: "2026-12-06T10:00:00Z" },
};
const lastRun = (p: { file: string; test: string }) => runs[`${p.file} ${p.test}`];

test("a change is assessed: what it may affect, what proves it, what ran here, and what no proof reaches", () => {
  const a = assess({ base: "r1", revision: "r2", changed: ["test/parse.test.ts", "src/util.ts", "src/recovery.ts", "README.md", "src/gone.ts", "tools/x.py"], promises, graph, lastRun, exists: (f) => f !== "src/gone.ts" });
  // The config promise is affected through an import two steps away; it last ran before this change.
  expect(a.affected.map((x) => [x.id, x.state, x.why, x.says])).toEqual([
    ["config/unknown-keys", "not run", "src/util.ts changed", "not run here; last ran at r1"],
    ["parse/empty", "proved", "test/parse.test.ts changed", "proved at this revision"],
  ]);
  // Untouched promises are not listed, whoever proves them; a deleted file and docs are not unclaimed code.
  expect(a.unclaimed).toEqual(["src/recovery.ts"]);
  expect(a.untraced).toEqual(["tools/x.py"]);
  expect(a.next).toEqual(["hs assess --run"]);
  const text = renderAssessment(a);
  expect(text).toContain("? unknown configuration keys are rejected\n      src/util.ts changed; not run here; last ran at r1");
  expect(text).toContain("! src/recovery.ts");
  // Plain words: no internal vocabulary in what a person reads.
  expect(text).not.toMatch(/\b(pin|ratchet|atlas|envelope|census)s?\b/i);
});

test("a provider's proof counts at its own revision, and a failed proof is listed first", () => {
  const failing: Record<string, Run> = { ...runs, "test/render.test.ts colour": { holds: false, revision: "r2", at: "2026-12-07T11:00:00Z" } };
  const a = assess({ base: "r1", revision: "r2", changed: ["spec/format.kyr", "src/render.ts"], promises, graph, lastRun: (p) => failing[`${p.file} ${p.test}`] });
  expect(a.affected.map((x) => [x.id, x.state, x.says])).toEqual([
    ["render/colour", "failed", "its proof failed at this revision"],
    ["format/comments", "proved", "proved by kyrie at this revision"],
  ]);
  const stale = assess({ base: "r1", revision: "r3", changed: ["spec/format.kyr"], promises, graph, lastRun });
  expect(stale.affected[0]!.says).toBe("kyrie's proof is from r2, not this revision");
  expect(stale.next).toEqual(["hs verify"]);
});
