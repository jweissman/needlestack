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

// NS-582, issue #11 req 6: the window is bound to exact identities; every keep and drop has its why.
test("the window keeps or drops each observation by identity, and says why (NS-582)", async () => {
  const { gateReadiness, renderReadiness, responsibilitiesOf, windowCompat } = await import("./shadow.ts");
  const ident = (o: Partial<NonNullable<ShadowObservation["adoption"]>["identity"]> = {}) => ({ version: "0.3.3", provider: "p1", oracle: "o1", census: "c1", config: "k1", ...o });
  const adopt = (day: number, revision: string, over: { tool?: string; config?: string; identity?: ReturnType<typeof ident> | null } = {}): ShadowObservation => ({
    ...obs(day, revision, []),
    adoption: {
      tool: over.tool ?? "0.3.3@abc", config: over.config ?? "k1", hs: { fails: false, families: [], ms: 1 }, oracle: { fails: false, exit: 0, ms: 1 },
      provider: { holds: true, failed: [], nondeterministic: false, timedOut: false }, accepted: true,
      ...(over.identity === null ? {} : { identity: over.identity ?? ident() }),
    },
  });
  const all = [
    adopt(1, "r1", { tool: "0.2.9@x", identity: ident({ version: "0.2.9" }) }), // another minor
    adopt(2, "r2", { identity: ident({ oracle: "o0" }) }), // another oracle
    adopt(3, "r3", { identity: ident({ provider: "p0", config: "k0" }), config: "k0" }), // provider (config follows it)
    adopt(4, "r4", { config: "k0", identity: ident({ config: "k0" }) }), // config alone
    adopt(5, "r5", { tool: "0.3.1@y" }), // same minor, other patch: kept
    adopt(6, "r6", { identity: null }), // before identities were recorded: kept, said so
    adopt(7, "r7"),
  ];
  const { kept, compat } = windowCompat(all);
  expect(kept.map((o) => o.revision)).toEqual(["r5", "r6", "r7"]);
  expect(compat.keptWithoutIdentity).toBe(1);
  expect(compat.droppedObservations.map((d) => [d.revision, d.why.length])).toEqual([["r1", 1], ["r2", 1], ["r3", 1], ["r4", 1]]);
  expect(compat.droppedObservations[0]!.why[0]).toMatch(/^hs 0\.2\.9 → 0\.3\.3: a different minor/);
  expect(compat.droppedObservations[3]!.why[0]).toMatch(/^\.haystack k0 → k1/);
  expect(compat.reasons).toEqual([{ reason: "hs version", count: 1 }, { reason: "native oracle", count: 1 }, { reason: "provider", count: 1 }, { reason: "config", count: 1 }]);
  // A new revision alone never drops anything.
  expect(windowCompat([adopt(1, "a"), adopt(2, "b")]).compat.dropped).toBe(0);

  const r = gateReadiness(all, [], { now: new Date(at(8)) });
  expect(r.observed).toEqual(["r5", "r6", "r7"]);
  expect(r.window!.dropped).toBe(4);
  expect(r.blockers[0]).toBe("3 of 5 revisions observed (4 earlier observations dropped: hs version, native oracle, provider, config changed)");
  const text = renderReadiness(r, responsibilitiesOf(r));
  expect(text).toContain("window identity      3 observations kept, 4 dropped");
  expect(text).toContain("1 observation kept, identity not recorded");
  expect(text).toContain("dropped for provider: 1 observation");
  expect(responsibilitiesOf(r).find((x) => x.id === "provider-integrity")!.reasons.join("\n")).toMatch(/4 earlier observations left out of the window/);
  // The plain report carries it too.
  expect(shadowReport(all, new Date(at(8))).window!.dropped).toBe(4);
});

test("hs shadow --adoption records the exact identities it was made under (NS-582)", () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-ident-"));
  roots.push(dir);
  const run = (...args: string[]) => Bun.spawnSync(["bun", HS, "--root", dir, ...args], { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
  Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "x"], { cwd: dir });
  writeFileSync(join(dir, "p.sh"), `echo '{"schema":1,"items":[]}'\n`);
  writeFileSync(join(dir, ".haystack"), `[provider.p]\ncommand = ["sh", "p.sh"]\n\n[adopt]\nprovider = "p"\noracle = "true"\n`);
  const r = run("shadow", "--adoption", "--json");
  const o = JSON.parse(r.stdout.toString());
  expect(o.adoption.identity).toMatchObject({ version: expect.any(String), provider: expect.stringMatching(/^[0-9a-f]{12}$/), oracle: expect.stringMatching(/^[0-9a-f]{12}$/), census: "none", config: o.adoption.config });
});
