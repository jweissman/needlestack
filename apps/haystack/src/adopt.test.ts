// Issue #5: provider adoption. The plan writes nothing; init recognises a control plane; readiness is a factual
// disposition that refuses promotion while anything is unexplained or unobserved.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyAdoption, planAdoption, planPromotion, type ParityRun } from "./adopt.ts";
import { controlPlane } from "./init.ts";
import { gateReadiness, REQUIRED_CASES, type ShadowObservation } from "./shadow.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "hs-adopt-"));
  made.push(d);
  return d;
};

test("the adoption plan names every file and why, writes nothing, and --apply never overwrites (NS-353)", () => {
  const root = dir();
  writeFileSync(join(root, "package.json"), "{}");
  const plan = planAdoption(root, { command: "bun scripts/haystack.ts provide", oracle: "bun scripts/haystack.ts verify --json", inputs: ["doc/**"] });
  expect(plan.files.map((f) => f.path)).toEqual([".haystack", "test/haystack-adoption.test.ts", ".github/workflows/haystack-shadow.yml"]);
  expect(plan.files.every((f) => f.why.length > 20)).toBe(true);
  expect(readdirSync(root)).toEqual(["package.json"]);
  const config = plan.files[0]!.text;
  expect(config).toContain('sources = ["provider:native"]');
  expect(config).toContain('source = "provider:native"');
  expect(config).toContain('census = "ratchets/haystack-census.json"');
  expect(config).toContain('oracle = "bun scripts/haystack.ts verify --json"');
  expect(plan.files[2]!.text).toContain("continue-on-error: true");

  // Without a command, a skeleton built on packages/provider; an existing .haystack is kept.
  writeFileSync(join(root, ".haystack"), "# mine\n");
  const bare = planAdoption(root, {});
  expect(bare.files.find((f) => f.path === ".haystack")!.action).toBe("keep");
  expect(bare.files.find((f) => f.path === "scripts/haystack-provider.ts")!.text).toContain("packages/provider");
  const written = applyAdoption(root, bare);
  expect(written).not.toContain(".haystack");
  expect(Bun.file(join(root, ".haystack")).text()).resolves.toBe("# mine\n");
});

test("hs init recognises a control plane by its scripts and files, and guesses its gate only when nothing says (NS-355)", () => {
  expect(controlPlane({ test: "bun test" }, ["src/a.ts"])).toBeUndefined();
  const seen = controlPlane({ haystack: "bun scripts/haystack.ts", verify: "bun scripts/haystack.ts verify --json" }, ["scripts/haystack.ts"])!;
  expect(seen).toMatchObject({ verify: "bun scripts/haystack.ts verify --json", provide: "bun scripts/haystack.ts provide", guessed: false });
  expect(seen.evidence).toHaveLength(3);
  expect(controlPlane({}, ["tools/planning.py"])).toMatchObject({ verify: "python3 tools/planning.py verify --json", guessed: true });
});

const obs = (revision: string, hsFails: boolean, nativeFails: boolean, at = "2026-12-08T10:00:00Z"): ShadowObservation => ({
  at,
  revision,
  configured: true,
  read: { sources: [], rows: 0, atlas: null },
  findings: [],
  unread: [],
  checks: [],
  adoption: { tool: "0.2.1@abc1234", config: "c1", hs: { fails: hsFails, families: [], ms: 10 }, oracle: { fails: nativeFails, exit: nativeFails ? 1 : 0, ms: 10 }, provider: { holds: true, failed: [], nondeterministic: false, timedOut: false }, accepted: !hsFails, ids: { items: 4, pins: 4, capabilities: 3, sets: "s" } },
});
const parity = (verdict: "agree" | "disagree" = "agree"): ParityRun => ({ schema: 1, at: "2026-12-08T09:00:00Z", revision: "r0", tool: "t", provider: "native", cases: REQUIRED_CASES.map((c) => ({ case: c, kind: "source" as const, removed: [], verdict: c === "missing pin" ? verdict : "agree", why: "" })), disagreements: verdict === "disagree" ? 1 : 0 });
const now = new Date("2026-12-09T00:00:00Z");

test("readiness refuses while revisions are missing, a disagreement is unexplained, or a case never agreed; then names no blocker (NS-356)", () => {
  const five = ["a1", "a2", "a3", "a4", "a5"].map((r) => obs(r, false, false));
  expect(gateReadiness(five.slice(0, 2), [parity()], { now }).disposition).toBe("not ready: 2 of 5 revisions observed");
  const disagreeing = [...five, obs("b6", false, true)];
  const r = gateReadiness(disagreeing, [parity()], { now });
  expect(r.falsePasses).toBe(1);
  expect(r.disposition).toStartWith("not ready: 1 unexplained parity disagreement");
  expect(gateReadiness(disagreeing, [parity()], { now, explained: { b6: "the native census held a stale id" } }).blockers).toEqual([]);
  expect(gateReadiness(five, [], { now }).blockers).toContain("no parity run in the window: hs adopt parity");
  expect(gateReadiness(five, [parity("disagree")], { now }).blockers).toContain("acceptance not agreeing in the latest run: missing pin");
  const ready = gateReadiness(five, [parity()], { now, trunk: ["a1", "a2", "zz9"] });
  expect(ready.blockers).toEqual([]);
  expect(ready.missing).toEqual(["zz9"]);
  expect(ready.disposition).toStartWith("no known blocker: 5 revisions agree");
});

test("promotion is refused with the blockers while any remains, and never plans a census change (NS-357)", () => {
  const root = dir();
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  writeFileSync(join(root, ".github/workflows/haystack-shadow.yml"), "name: haystack-shadow\n");
  const refused = planPromotion(root, gateReadiness([obs("a1", false, false)], [parity()], { now }));
  expect(refused.ready).toBe(false);
  expect(refused.files).toEqual([]);
  const five = ["a1", "a2", "a3", "a4", "a5"].map((r) => obs(r, false, false));
  const p = planPromotion(root, gateReadiness(five, [parity()], { now }));
  expect(p.files.map((f) => `${f.action} ${f.path}`)).toEqual(["write .github/workflows/haystack.yml", "remove .github/workflows/haystack-shadow.yml", "write .haystack-adoption.json"]);
  expect(p.files.some((f) => /census/.test(f.path))).toBe(false);
  const kept = planPromotion(root, gateReadiness(five, [parity()], { now }), { keepOracle: true });
  expect(kept.files.find((f) => f.path.endsWith("haystack-shadow.yml"))!.action).toBe("keep");
  applyAdoption(root, p);
  expect(existsSync(join(root, ".github/workflows/haystack-shadow.yml"))).toBe(false);
  expect(JSON.parse(require("node:fs").readFileSync(join(root, ".haystack-adoption.json"), "utf8")).window.revisions).toBe(5);
});

test("offboarding removes what adoption wrote and the provider's census, and keeps the repository's own appliance", async () => {
  const { haystackFiles } = await import("./upkeep.ts");
  const root = dir();
  for (const f of [".haystack", "ratchets/haystack-census.json", "test/haystack-adoption.test.ts", ".github/workflows/haystack-shadow.yml", ".haystack-adoption.json", "scripts/haystack.ts", "ratchets/census.json"]) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), "x");
  }
  const files = haystackFiles(root, { provider: { native: { command: "bun scripts/haystack.ts provide", census: "ratchets/haystack-census.json" } } } as never);
  expect(files).toEqual([".github/workflows/haystack-shadow.yml", ".haystack", ".haystack-adoption.json", "ratchets/haystack-census.json", "test/haystack-adoption.test.ts"]);
});
