import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { evidenceHealth, proofLine, renderEvidenceHealth } from "./evidence-health.ts";
import { asksOf } from "./pin-syntax.ts";

// NS-212: a fixture repository, no network, nothing run.

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-evidence-health-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  mkdirSync(join(root, "test"));
  writeFileSync(join(root, "test/a.test.ts"), `import { test } from "bun:test";\ntest("one", () => {});\ntest("two", () => {});\n`);
  writeFileSync(
    join(root, "atlas.md"),
    [
      "## I. Things",
      "### A. Pinned",
      "- `alpha` Alpha",
      "  - pin: first → test/a.test.ts › one",
      "  - pin: second → test/a.test.ts › one",
      "  - pin: third → test/a.test.ts › one",
      "  - pin: renamed → test/a.test.ts › was renamed",
      "  - pin: lost → test/missing.test.ts › x",
      "- `beta` Beta (no pin)",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(root, "register.md"),
    [
      "| id | what | kind | state | pri | capability | owner |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| T-1 | owned, pinned | defect | open | P1 | alpha | agent |",
      "| T-2 | unowned, unpinned | defect | open | P2 | beta |  |",
      "| T-3 | unowned P3 is fine | defect | open | P3 | alpha |  |",
      "| T-4 | closed | defect | closed | P0 | beta |  |",
      "",
    ].join("\n"),
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const config = { register: { sources: ["register.md"] }, atlas: { source: "atlas.md" } } as unknown as HaystackConfig;

test("each part is a count and the rows behind it", async () => {
  const e = await evidenceHealth(root, config);
  expect(e.schema).toBe(1);
  expect(e.fragile.rows.map((r) => [r.kind, r.proof, r.pins.length])).toEqual([
    ["file", "test/a.test.ts", 4],
    ["test", "test/a.test.ts › one", 3],
  ]);
  expect(e.fragile.count).toBe(2);
  expect(e.gone.rows.map((r) => [r.pin, r.why])).toEqual([
    ["alpha/renamed", "test gone or renamed"],
    ["alpha/lost", "file gone"],
  ]);
  expect(e.unproven.rows).toEqual([{ id: "T-2", pri: "P2", capability: "beta" }]);
  expect(e.unowned.rows).toEqual([{ id: "T-2", pri: "P2" }]);
  expect(e.age.last_verify).toBeNull();
  expect(e.age.unrecorded.count).toBe(5);
  expect(proofLine(e)).toContain("2 proofs gone");
  // NS-522: plain words; unowned work is the work line's, not this one's.
  expect(proofLine(e)).toContain("0 of 5 claims checked here");
  expect(proofLine(e)).toContain("2 tests or files each hold up 3+ claims");
  expect(proofLine(e)).not.toContain("unowned");
});

test("the human view shows at most five rows and says how to see the rest", async () => {
  const e = await evidenceHealth(root, config);
  e.unowned.rows = Array.from({ length: 7 }, (_, i) => ({ id: `T-${i}`, pri: "P2" }));
  e.unowned.count = 7;
  const short = renderEvidenceHealth(e);
  expect(short).toContain("+2 more (--full)");
  expect(short).not.toContain("T-6");
  expect(renderEvidenceHealth(e, { full: true })).toContain("T-6");
});

test("a capability whose pins say only what is there is named; one claim about a limit is enough (NS-210)", async () => {
  const config = { register: { sources: ["register.md"] }, atlas: { source: "atlas.md" } } as HaystackConfig;
  expect((await evidenceHealth(root, config)).shallow).toEqual({ count: 1, rows: [{ capability: "alpha", pins: 5 }] });
  writeFileSync(join(root, "atlas.md"), "## I. Things\n### A. Pinned\n- `alpha` Alpha\n  - pin: first → test/a.test.ts › one\n  - pin: it never spins twice → test/a.test.ts › two\n");
  const e = await evidenceHealth(root, config);
  expect(e.shallow.count).toBe(0);
  expect(renderEvidenceHealth(e)).toContain("every pinned capability has a claim about a limit or a failure");
});

test("what a claim asks is read from its words", () => {
  const asks: Record<string, string> = { "a worker can't push": "limit", "hs shadow changes nothing": "limit", "hs and hsr answer the same": "agreement", "a read answers within 50 ms": "budget", "a missing file is named": "condition", "the board shows columns by state": "presence", "the note is kept": "presence" };
  for (const [claim, kind] of Object.entries(asks)) expect([claim, asksOf(claim)] as string[]).toEqual([claim, kind]);
});
