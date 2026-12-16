// NS-323: shadow adoption. hs watches without changing anything, then proposes the smallest first gate.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firstGate, renderShadow, shadowReport, type ShadowObservation } from "./shadow.ts";

const HS = new URL("./cli.ts", import.meta.url).pathname;
const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const at = (day: number) => new Date(Date.UTC(2026, 11, 1 + day)).toISOString();
const obs = (day: number, revision: string, findings: ShadowObservation["findings"], checks: ShadowObservation["checks"] = []): ShadowObservation => ({
  at: at(day), revision, configured: false, read: { sources: ["docs/bugs.md"], rows: 12, atlas: null }, findings, unread: [], checks,
});
const f = (rule: string, where: string, level: "error" | "warning" = "warning") => ({ level, rule, where, says: `${rule} at ${where}` });

test("the window's report: recurring against once, drift, costly checks, and a first gate that starts green (NS-323)", () => {
  const window = [
    obs(0, "a1", [f("missing-state", "docs/bugs.md:4"), f("flaky", "docs/bugs.md:9")], [{ name: "test", passed: true, seconds: 3 }, { name: "lint", passed: true, seconds: 200 }]),
    obs(0, "a1", [f("missing-state", "docs/bugs.md:4")]), // the same commit again is not recurrence
    obs(2, "b2", [f("missing-state", "docs/bugs.md:4"), f("pin-proof-missing", "docs/map.md:7")], [{ name: "test", passed: true, seconds: 5 }, { name: "check", passed: false, seconds: 2 }]),
    obs(3, "c3", [f("missing-state", "docs/bugs.md:4"), f("pin-proof-missing", "docs/map.md:7")], [{ name: "test", passed: true, seconds: 4 }, { name: "check", passed: true, seconds: 2 }]),
    obs(-30, "old", [f("ancient", "x")]), // outside the window
  ];
  const r = shadowReport(window, new Date(at(4)), 7);
  expect([r.observations, r.revisions]).toEqual([4, 3]);
  expect(r.recurring.map((x) => [x.rule, x.seen])).toEqual([["missing-state", 3], ["pin-proof-missing", 2]]);
  expect(r.once.map((x) => x.rule)).toEqual(["flaky"]);
  expect(r.drifted.map((x) => x.where)).toEqual(["docs/map.md:7"]);
  expect(r.checks).toEqual([
    { name: "check", median: 2, passed: 1, runs: 2 },
    { name: "lint", median: 200, passed: 1, runs: 1 },
    { name: "test", median: 4, passed: 3, runs: 3 },
  ]);
  expect(r.fresh).toEqual([]);
  // Lint is clean of errors, test always passed and is cheap; check failed once and lint is costly, so they wait.
  expect(r.gate.requires).toEqual(["lint", "repo:test"]);
  expect(r.gate.why.join("\n")).toContain("repo:check waits: it failed 1 of 2 runs");
  expect(r.gate.why.join("\n")).toContain("repo:lint waits: 200s is costly");
  const words = renderShadow(r);
  expect(words).toContain("Useful against noisy: 2 recurring, 1 once.");
  expect(words).toContain("The smallest first gate: lint + repo:test");
  // An error today keeps lint out: the first gate starts green.
  expect(firstGate(obs(5, "d4", [f("bad-row", "docs/bugs.md:2", "error")]), []).requires).toEqual([]);
  // No register rows: lint has nothing to vouch for. Of several passing checks, the broadest one, alone.
  const empty = { ...obs(5, "d4", []), read: { sources: ["docs/register.md"], rows: 0, atlas: null } };
  const cheap = (name: string) => ({ name, median: 2, passed: 1, runs: 1 });
  const g = firstGate(empty, [cheap("lint"), cheap("test"), cheap("typecheck"), cheap("check")]);
  expect(g.requires).toEqual(["repo:check"]);
  expect(g.why).toContain("lint waits: no register rows were found to read");
  expect(g.why).toContain("repo:test can follow: repo:check is the first gate's check (and may already run it)");
  // A finding seen at one revision is reported as too new to call, not dropped.
  expect(shadowReport([obs(1, "a1", [f("odd", "x")])], new Date(at(2))).fresh.map((x) => x.rule)).toEqual(["odd"]);
  expect(renderShadow(shadowReport([], new Date(at(4))))).toContain("hs has not watched this repository");
});

test("hs shadow changes nothing in the repository; the report proposes a .haystack that --apply writes (NS-323)", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-shadow-"));
  roots.push(root);
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root, stdout: "pipe", stderr: "pipe" }).stdout.toString();
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "t", scripts: { test: "bun test --help", deploy: "echo never" } }));
  writeFileSync(join(root, "bun.lock"), "");
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs", "bugs.md"), "| id | what | state |\n| --- | --- | --- |\n| B-1 | it breaks | open |\n| B-2 | it is slow | closed |\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start");
  const hs = (...a: string[]) => Bun.spawnSync([process.execPath, HS, "--root", root, ...a], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "" } });

  const first = hs("shadow", "--run");
  expect(first.exitCode).toBe(0);
  expect(first.stdout.toString()).toContain("nothing in this repository changed");
  expect(first.stdout.toString()).toContain("test ✓");
  expect(first.stdout.toString()).not.toContain("deploy"); // only checks, never a command that changes anything
  expect(git("status", "--porcelain", "--untracked-files=all")).toBe("");
  expect(existsSync(join(root, ".git", "haystack", "shadow.ndjson"))).toBe(true);

  const report = hs("shadow", "report");
  expect(report.stdout.toString()).toContain("The smallest first gate: lint + repo:test");
  expect(existsSync(join(root, ".haystack"))).toBe(false);

  expect(hs("shadow", "report", "--apply").exitCode).toBe(0);
  const written = readFileSync(join(root, ".haystack"), "utf8");
  expect(written).toContain('requires = ["lint", "repo:test"]');
  expect(written).toContain("docs/bugs.md");
  expect(hs("verify").exitCode).toBe(0); // the first gate starts green
});

// NS-581, issue #11: a queue kept elsewhere is observed, never driven, so active landing stays blocked with Kyrie's gaps named.
test("an observed external queue never makes active landing trial-ready; queue_support does", async () => {
  const { responsibilitiesOf } = await import("./shadow.ts");
  const r = { days: 14, need: 5, observed: ["a", "b"], missing: [], disagreements: [], falseFailures: 0, falsePasses: 0, nondeterministic: [], providerFailures: [], rejected: [], identityChanges: [], tools: [], configs: 1, cases: [], blockers: ["2 of 5 revisions observed"], disposition: "keep observing" };
  const active = (config: Parameters<typeof responsibilitiesOf>[1]) => responsibilitiesOf(r, config).find((x) => x.id === "active-landing")!;
  const external = active({ landing: { external: { command: ["bun", "q.ts"] } } });
  expect(external.status).toBe("blocked");
  expect(external.reasons[0]).toMatch(/observed only.*watch CI.*guard reverts/);
  expect(responsibilitiesOf(r, { landing: { external: { command: ["bun", "q.ts"] } } }).find((x) => x.id === "landing-queue-observation")!.status).toBe("ready");
  expect(active({ land: { queue_support: "queue" } }).status).toBe("trial-ready");
  expect(active({}).status).toBe("blocked");
});
