import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { lintFacts, verify, type RunContext } from "./execute.ts";
import { runGate } from "./gate.ts";

// NS-315 (Kyrie's N1): one facts snapshot per command. Kyrie's second trial needed requires = ["pins", "lint", …]
// because lint could read a provider's items only after pins had run it; lint alone on a cold clone saw nothing.

let root: string;
let revision: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-facts-"));
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe" });
  git("init", "-q");
  writeFileSync(join(root, "atlas.md"), "## I. World\n- `travel` Travel\n");
  // The provider counts its runs (outside the repository's sources) and prints items and one pin for this revision.
  writeFileSync(
    join(root, "provide.sh"),
    [
      "echo run >> runs.log",
      'rev=$(git rev-parse HEAD)',
      `printf '{"schema":1,"revision":"%s","items":[{"id":"MG-1","what":"roads join","state":"open","kind":"defect","pri":"P2","capability":"travel"},{"id":"MG-2","what":"rivers flow","state":"closed","capability":"travel"}],"pins":[{"id":"travel/gold","capability":"travel","claim":"gold","proofs":[{"file":"spec/t.mag","test":"gold"}],"holds":true}]}' "$rev"`,
    ].join("\n"),
  );
  git("add", ".");
  git("commit", "-qm", "seed");
  revision = git("rev-parse", "HEAD").stdout.toString().trim();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const config = (): HaystackConfig =>
  ({
    register: { sources: ["provider:specs"] },
    atlas: "atlas.md",
    provider: { specs: { command: "sh provide.sh" } },
    gate: { lintFirst: { requires: ["lint", "pins"] }, pinsFirst: { requires: ["pins", "lint"] } },
  }) as unknown as HaystackConfig;
const context = (): RunContext => ({ root, config: config(), runner: "test", revision });
const runs = () => (existsSync(join(root, "runs.log")) ? readFileSync(join(root, "runs.log"), "utf8").trim().split("\n").length : 0);

test("a cold gate reads a provider's items in lint without pins running first, and the provider runs once", async () => {
  const lintFirst = await runGate(context(), "lintFirst");
  expect(lintFirst.passed).toBe(true);
  expect(runs()).toBe(1);
  // The other order gives the same verdict; a new command is a new snapshot, so it runs the provider again, once.
  const pinsFirst = await runGate(context(), "pinsFirst");
  expect(pinsFirst.passed).toBe(true);
  expect(pinsFirst.requirements.map((r) => [r.requirement, r.passed])).toEqual([["pins", true], ["lint", true]]);
  expect(runs()).toBe(2);
});

test("lint alone on a cold clone sees the provider's items, not 'no items yet'", async () => {
  const r = await lintFacts(context());
  expect(r.errors).toEqual([]);
  expect(r.warnings.filter((w) => w.rule === "missing-source")).toEqual([]);
  expect(r.checked.rows).toBe(2);
});

test("verify builds one snapshot: items and provided pins agree, and the provider ran once", async () => {
  const v = await verify(context());
  expect(v.failures).toEqual([]);
  expect(v.stats.items).toBe(2);
  expect(v.stats.open).toBe(1);
  expect(v.pins.map((p) => p.name)).toContain("travel/gold");
  expect(runs()).toBe(1);
});

test("a provider that fails is a fault every reader sees in the same command", async () => {
  writeFileSync(join(root, "provide.sh"), "echo run >> runs.log\nexit 3\n");
  const ctx = context();
  const v = await verify(ctx);
  expect(v.failures.some((f) => f.startsWith("pin: provider:specs"))).toBe(true);
  expect((await lintFacts(ctx)).warnings.find((w) => w.rule === "missing-source")?.message).toBe("the provider gave no items");
  expect(runs()).toBe(1);
});
