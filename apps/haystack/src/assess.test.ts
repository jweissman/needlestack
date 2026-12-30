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

test("a spec whose whole record no longer holds is due though no changed file accounts for it, and what does is said (NS-884)", () => {
  const recorded = new Map([
    ["test/parse.test.ts", { whole: true, state: "must run" as const, why: "changed: what git ls-files says", apart: "what git ls-files says changed" }],
    ["test/config.test.ts", { whole: true, state: "failed" as const, apart: "its last run, on these files, failed" }],
    ["test/render.test.ts", { whole: true, state: "proved" as const }],
  ]);
  const a = assess({ base: "r1", revision: "r2", changed: [], promises, graph, lastRun, recorded });
  expect(a.affected.map((x) => [x.id, x.state, x.why])).toEqual([["config/unknown-keys", "failed", "its last run, on these files, failed"], ["parse/empty", "not run", "what git ls-files says changed"]]);
  expect(a.must_run).toEqual(["test/config.test.ts", "test/parse.test.ts"]);
  expect(a.apart).toEqual([{ spec: "test/config.test.ts", why: "its last run, on these files, failed" }, { spec: "test/parse.test.ts", why: "what git ls-files says changed" }]);
  // A changed file accounts for it: it is not said twice.
  const b = assess({ base: "r1", revision: "r2", changed: ["src/parse.ts"], promises, graph, lastRun, recorded: new Map([["test/parse.test.ts", { whole: true, state: "must run", why: "changed: src/parse.ts", because: "src/parse.ts" }]]) });
  expect([b.must_run, b.apart]).toEqual([["test/parse.test.ts"], []]);
});

test("changed code a proof reads and does not import is said apart, with the spec that reads it, and is not called unread (NS-1014)", () => {
  const recorded = new Map([
    ["test/render.test.ts", { whole: true, state: "must run" as const, why: "changed: src/cli.ts", because: "src/cli.ts", opened: ["src/cli.ts", "src/render.ts", "tools/x.py"] }],
    ["test/parse.test.ts", { whole: false, state: "proved" as const, opened: ["src/cli.ts"] }],
    ["test/no-promise.test.ts", { whole: true, state: "proved" as const, opened: ["src/recovery.ts"] }],
  ]);
  const a = assess({ base: "r1", revision: "r2", changed: ["src/cli.ts", "src/recovery.ts", "src/render.ts", "tools/x.py", "tools/y.py"], promises, graph, lastRun, recorded });
  expect(a.only_read).toEqual([{ file: "src/cli.ts", by: "test/parse.test.ts" }, { file: "tools/x.py", by: "test/render.test.ts" }]);
  // Read by a spec that proves no promise, it is covered by none.
  expect([a.unclaimed, a.untraced]).toEqual([["src/recovery.ts"], ["tools/y.py"]]);
  const text = renderAssessment(a);
  expect(text).toContain("imports or reads it (1)\n  ! src/recovery.ts");
  expect(text).toContain("· src/cli.ts  read by test/parse.test.ts");
});

test("a promise whose proof still imports the old name of a moved file is affected (NS-961)", () => {
  const a = assess({ base: "r1", revision: "r2", changed: ["src/parse.ts", "src/parser.ts"], promises, graph, lastRun, exists: (f) => f !== "src/parse.ts" });
  expect(a.affected.map((x) => [x.id, x.why])).toEqual([["parse/empty", "src/parse.ts changed"]]);
  expect(a.unclaimed).toEqual(["src/parser.ts"]);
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

test("a change to a file a command writes is said to be generated, and is not unclaimed code (NS-371)", async () => {
  const { generatedBy } = await import("./generated.ts");
  const madeBy = generatedBy({ "web/bundle.js": "make: bun run bundle", "*.census.json": "make: bun scripts/census.ts", "CHANGELOG.md": "union" });
  const a = assess({ base: "r1", revision: "r2", changed: ["web/bundle.js", "data/a.census.json", "src/new.ts", "CHANGELOG.md"], promises, graph, lastRun, madeBy });
  expect(a.generated).toEqual([{ command: "bun run bundle", files: ["web/bundle.js"] }, { command: "bun scripts/census.ts", files: ["data/a.census.json"] }]);
  expect(a.unclaimed).toEqual(["src/new.ts"]);
  expect(renderAssessment(a)).toContain("Generated: web/bundle.js\n  written by `bun run bundle`: change what it reads and run it again");
  expect(assess({ base: "r1", revision: "r2", changed: ["src/new.ts"], promises, graph, lastRun, madeBy }).generated).toBeUndefined();
});
