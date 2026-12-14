// Issue #5: provider adoption. The plan writes nothing; init recognises a control plane; readiness is a factual
// disposition that refuses promotion while anything is unexplained or unobserved.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/config.ts";
import { adoptParity, applyAdoption, CASES, planAdoption, planPromotion, renderParity, renderPlan, testTimeout, testTopology, type ParityRun } from "./adopt.ts";
import { manifest, validate } from "../../../packages/provider/src/index.ts";
import { controlPlane, propose, type Discovery } from "./init.ts";
import { gateReadiness, type ShadowObservation } from "./shadow.ts";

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

  // Without a command, a self-contained skeleton (NS-478); an existing .haystack is kept.
  writeFileSync(join(root, ".haystack"), "# mine\n");
  const bare = planAdoption(root, {});
  expect(bare.files.find((f) => f.path === ".haystack")!.action).toBe("keep");
  expect(bare.files.find((f) => f.path === "scripts/haystack-provider.ts")!.text).toContain("schema: 1");
  const written = applyAdoption(root, bare);
  expect(written).not.toContain(".haystack");
  expect(Bun.file(join(root, ".haystack")).text()).resolves.toBe("# mine\n");
});

test("hs init recognises a control plane by its scripts and files, and guesses its gate only when nothing says (NS-355)", () => {
  expect(controlPlane({ test: "bun test" }, ["src/a.ts"])).toBeUndefined();
  const seen = controlPlane({ haystack: "bun scripts/haystack.ts", verify: "bun scripts/haystack.ts verify --json" }, ["scripts/haystack.ts"])!;
  expect(seen).toMatchObject({ verify: "bun scripts/haystack.ts verify --json", guessed: false });
  expect(seen.provide).toBeUndefined();
  expect(seen.evidence).toHaveLength(3);
  const named = controlPlane({}, ["tools/planning.py"], { "tools/planning.py": "def main(): pass" })!;
  expect(named).toMatchObject({ runner: "python3 tools/planning.py", guessed: true });
  expect(named.verify).toBeUndefined();
  expect(named.provide).toBeUndefined();
});

const base = (): Discovery => ({ manager: "bun", scripts: {}, testFiles: 0, ci: [], register: undefined, registers: [], states: [], wrapper: undefined, baselines: [] });

// Kyrie's layout (rehearsal 2026-12-10, NS-477): a package script wires the gate; a page renderer only matches by name.
const kyrieScripts = {
  haystack: "bun scripts/haystack.ts verify",
  "check:fast:run": "bun run haystack && bun run typecheck:fast && bun run lint:fast",
  "docs:build": "bun scripts/feature-map.ts --write",
};
const kyrieFiles = ["scripts/feature-map-page.tsx", "scripts/feature-map.ts", "scripts/haystack.ts", "scripts/planning-views.ts"];
const kyrieTexts = {
  "scripts/haystack.ts": [
    "const help = `",
    "  issues [--state open] [--json]",
    "  verify [--json]",
    "`;",
    "if (command === 'verify') { return this.verify(o.flags.has('json')); }",
    "if (command === 'issues') { return this.issues(o.flags.has('json')); }",
  ].join("\n"),
  "scripts/feature-map-page.tsx": "export const page = () => <html/>;",
  "scripts/feature-map.ts": "const write = process.argv.includes('--write');",
};

test("hs init prefers the script package.json wires as the gate and proposes only modes it has seen declared (NS-477)", () => {
  const plane = controlPlane(kyrieScripts, kyrieFiles, kyrieTexts)!;
  expect(plane.guessed).toBe(false);
  expect(plane.verify).toBe("bun scripts/haystack.ts verify --json");
  expect(plane.provide).toBeUndefined();
  expect(plane.items).toBe("bun scripts/haystack.ts issues --json");
  // The gate-chained script is listed first, then the one a script merely runs, then the name-only matches; all stay listed.
  const files = plane.evidence.filter((e) => e.startsWith("scripts/"));
  expect(files[0]).toContain('scripts/haystack.ts: script "haystack" runs it, and package.json script "check:fast:run" runs that script as a gate');
  expect(files[1]).toStartWith('scripts/feature-map.ts: package.json script "docs:build" runs it, not as a check');
  expect(files.some((e) => e.startsWith("scripts/feature-map-page.tsx") && e.includes("by its name"))).toBe(true);

  const text = propose({ ...base(), controlPlane: plane });
  expect(text).toContain('hs adopt provider --oracle "bun scripts/haystack.ts verify --json"');
  expect(text).not.toContain("feature-map-page.tsx provide");
  expect(text).not.toContain("provider --command");
  expect(text).toContain("`bun scripts/haystack.ts issues --json` lists the items a provider can map");
});

test("a mode is proposed only if the script text declares it; a CI step counts as a gate (NS-477)", () => {
  const withProvide = controlPlane({ haystack: "bun scripts/haystack.ts" }, ["scripts/haystack.ts"], { "scripts/haystack.ts": "switch (cmd) {\n case 'provide': break;\n}\nconst command = 'x'; if (command === 'verify') {}" })!;
  expect(withProvide.provide).toBe("bun scripts/haystack.ts provide");
  expect(withProvide.verify).toBe("bun scripts/haystack.ts verify");
  // The word in prose is not a dispatch.
  const prose = controlPlane({ haystack: "bun scripts/haystack.ts" }, ["scripts/haystack.ts"], { "scripts/haystack.ts": "// we should provide a verify mode some day" })!;
  expect(prose.provide).toBeUndefined();
  expect(prose.verify).toBeUndefined();
  const ci = controlPlane({ census: "bun scripts/census.ts check", planning: "bun scripts/planning.ts" }, ["scripts/census.ts", "scripts/planning.ts"], {}, ["bun run planning"])!;
  expect(ci.evidence.find((e) => e.startsWith("scripts/planning.ts"))).toContain("a CI step");
  expect(ci.evidence.filter((e) => e.startsWith("scripts/"))[0]).toStartWith("scripts/planning.ts");
});

test("a name-only match nothing wires says it is guessed and proposes no mode (NS-477)", () => {
  const plane = controlPlane({ test: "bun test" }, ["scripts/feature-map-page.tsx"], { "scripts/feature-map-page.tsx": "export const page = () => 1;" })!;
  expect(plane.guessed).toBe(true);
  const text = propose({ ...base(), controlPlane: plane });
  expect(text).toContain("`bun scripts/feature-map-page.tsx` (guessed from its name)");
  expect(text).toContain("proposes no mode");
  expect(text).not.toContain("provide\"");
  expect(text).not.toContain(" verify");
  expect(text).toContain("hs adopt provider\n");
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
const parity = (verdict: "agree" | "disagree" = "agree"): ParityRun => ({ schema: 1, at: "2026-12-08T09:00:00Z", revision: "r0", tool: "t", provider: "native", cases: CASES.map((c) => ({ case: c, kind: "source" as const, removed: [], verdict: c === "missing pin" ? verdict : "agree", why: "" })), disagreements: verdict === "disagree" ? 1 : 0 });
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

// NS-476: parity judges only when the unchanged case passes on both sides.
const PROVIDER_LIB = join(import.meta.dir, "../../../packages/provider/src/index.ts");

/** A repository whose provider and native gate both need deps/marker.txt, a git-ignored file that a fresh worktree lacks. */
function needy(adopt = ""): string {
  const root = dir();
  mkdirSync(join(root, "deps"));
  writeFileSync(join(root, "deps/marker.txt"), "installed\n");
  writeFileSync(join(root, ".gitignore"), "deps/\n");
  writeFileSync(join(root, "notes.md"), "# notes\nK-1 roads are continuous\nK-2 bridges hold\n");
  writeFileSync(
    join(root, "provide.ts"),
    `import { readFileSync } from "node:fs";
import { emit, manifest, revision } from ${JSON.stringify(PROVIDER_LIB)};
readFileSync("deps/marker.txt"); // Cannot find: ENOENT, as a missing package would
const items = readFileSync("notes.md", "utf8").split("\\n").flatMap((l, i) => { const m = /^(K-\\d+) (.*)/.exec(l); return m ? [{ id: m[1], what: m[2], state: "open", capability: "travel", file: "notes.md", line: i + 1 }] : []; });
emit(manifest({ revision: revision(), capabilities: [{ id: "travel", title: "Travel" }], items, pins: [] }));
`,
  );
  writeFileSync(join(root, "gate.sh"), `test -f deps/marker.txt || { echo "Cannot find package deem from packages/lang/src/parse.ts" >&2; exit 1; }\ngrep -q K-1 notes.md && grep -q K-2 notes.md || { echo "K-1 or K-2 has vanished" >&2; exit 1; }\n`);
  writeFileSync(
    join(root, ".haystack"),
    `[register]
sources = ["provider:native"]

[atlas]
source = "provider:native"

[provider.native]
command = "bun provide.ts"
inputs = ["notes.md"]
census = "ratchets/haystack-census.json"

[adopt]
provider = "native"
oracle = "sh gate.sh"
${adopt}
`,
  );
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdout: "ignore", stderr: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "one");
  return root;
}
const parityIn = async (root: string) => {
  return adoptParity(root, Bun.TOML.parse(readFileSync(join(root, ".haystack"), "utf8")) as HaystackConfig, { self: [process.execPath, join(import.meta.dir, "../../../bin/hs")] });
};

test("parity does not judge when the unchanged case fails on both sides, names why, and says the next step (NS-476)", async () => {
  const root = needy();
  const r = await parityIn(root);
  expect(r.established).toBe(false);
  expect(r.disagreements).toBe(0);
  expect(r.cases).toHaveLength(12);
  expect(r.completeness).toEqual({ required: 12, run: 0, not_run: [...CASES] }); // NS-534: nothing was judged
  expect(r.agreement).toBe(true);
  expect(r.cases.find((c) => c.case === "unchanged")!.verdict).toBe("baseline fails");
  const others = r.cases.filter((c) => c.case !== "unchanged");
  expect(others.every((c) => c.verdict === "not judged")).toBe(true);
  expect(r.cases.some((c) => c.verdict === "agree")).toBe(false);
  const sides = r.baseline!.failures.map((f) => f.side);
  expect(sides).toEqual(expect.arrayContaining(["hs", "native gate", "provider"]));
  expect(r.baseline!.failures.find((f) => f.side === "native gate")!.lines.join("\n")).toContain("Cannot find package deem");
  expect(r.baseline!.failures.find((f) => f.side === "provider")!.lines.join("\n")).toContain("ENOENT");
  // The next step names the dependency: there is no node_modules here, so it asks for a setup; with one, a link.
  expect(r.baseline!.next.join(" ")).toContain("[adopt] setup");
  const text = renderParity(r);
  expect(text).toContain("parity not established");
  expect(text).not.toContain("✓ no disagreement");
  expect(text).not.toMatch(/✓ (cold|warm|missing)/);
  expect(Bun.spawnSync(["git", "worktree", "list"], { cwd: root }).stdout.toString().trim().split("\n")).toHaveLength(1);
}, 60_000);

test("a missing node_modules gets the link advice; link makes the baseline pass and parity judges (NS-476)", async () => {
  const root = needy('link = ["deps"]');
  const withModules = needy();
  mkdirSync(join(withModules, "node_modules"));
  const broke = await parityIn(withModules);
  expect(broke.established).toBe(false);
  // The failure above says "Cannot find package"; node_modules exists, so the link is what to add.
  expect(broke.baseline!.next.join(" ")).toContain('link = ["node_modules"]');

  const r = await parityIn(root);
  expect(r.baseline).toBeUndefined(); // NS-534: the baseline held; established also needs every required case to have run, which this fixture does not give
  expect(r.agreement).toBe(true);
  expect(r.cases.find((c) => c.case === "unchanged")!.verdict).toBe("agree");
  expect(r.cases.filter((c) => c.verdict === "not judged")).toEqual([]);
  expect(r.cases.find((c) => c.case === "missing item")!.verdict).toBe("agree");
  expect(renderParity(r)).toContain("no disagreement");
}, 60_000);

test("setup runs once in each throwaway worktree, before any case; a failing setup is named, not judged (NS-476)", async () => {
  const count = join(dir(), "count");
  const root = needy(`setup = "mkdir -p deps && echo ok > deps/marker.txt && echo x >> ${count}"`);
  const r = await parityIn(root);
  expect(r.baseline).toBeUndefined(); // NS-534: the baseline held; established also needs every required case to have run, which this fixture does not give
  expect(r.agreement).toBe(true);
  expect(readFileSync(count, "utf8")).toBe("x\n");
  expect(existsSync(join(root, "deps/marker.txt"))).toBe(true); // the checkout's own, untouched

  const bad = await parityIn(needy('setup = "echo no network >&2; exit 7"'));
  expect(bad.established).toBe(false);
  expect(bad.baseline!.failures[0]).toMatchObject({ side: "worktree setup" });
  expect(bad.baseline!.failures[0]!.lines.join("\n")).toContain("no network");
  expect(bad.cases.every((c) => c.verdict !== "agree")).toBe(true);
}, 60_000);

test("hs adopt parity exits nonzero when parity is not established; hs adopt provider writes link only where it can work (NS-476)", () => {
  const root = needy();
  const r = Bun.spawnSync(["bun", join(import.meta.dir, "../../../bin/hs"), "adopt", "parity"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  expect(r.exitCode).toBe(1);
  expect(r.stdout.toString()).toContain("parity not established");

  const bare = dir();
  writeFileSync(join(bare, "package.json"), "{}");
  expect(planAdoption(bare, {}).files[0]!.text).toContain('# link = ["node_modules"]');
  mkdirSync(join(bare, "node_modules"));
  expect(planAdoption(bare, {}).files[0]!.text).toContain('# link = ["node_modules"]'); // no lockfile: not written
  writeFileSync(join(bare, "bun.lock"), "");
  const text = planAdoption(bare, {}).files[0]!.text;
  expect(text).toMatch(/^link = \["node_modules"\]/m);
  expect(text).toContain('# setup = "bun install --frozen-lockfile"');
}, 60_000);

test("discover reads the candidate scripts' text and proposes Kyrie's real gate, not a guess from the name (NS-477)", async () => {
  const root = dir();
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: kyrieScripts }));
  for (const f of kyrieFiles) writeFileSync(join(root, f), (kyrieTexts as Record<string, string>)[f] ?? "export {};");
  const { discover } = await import("./init.ts");
  const d = await discover(root);
  expect(d.controlPlane).toMatchObject({ verify: "bun scripts/haystack.ts verify --json", guessed: false });
  expect(d.controlPlane!.provide).toBeUndefined();
});

test("the provider skeleton imports nothing from needlestack and runs, outside any repository of ours, to a manifest hs accepts (NS-478)", () => {
  const skeleton = planAdoption(dir(), {}).files.find((f) => f.path === "scripts/haystack-provider.ts")!.text;
  expect(skeleton).not.toMatch(/needlestack/i);
  expect(skeleton).not.toMatch(/^\s*import\b/m);
  expect(skeleton).not.toContain("packages/provider");

  // A git repository in the system temp directory: no node_modules above it, no needlestack resolvable.
  const out = mkdtempSync(join(tmpdir(), "hs-skeleton-"));
  try {
    const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: out, stdout: "ignore", stderr: "ignore" });
    git("init", "-q");
    writeFileSync(join(out, "provider.ts"), skeleton);
    git("add", "-A");
    git("commit", "-qm", "one");
    const run = Bun.spawnSync([process.execPath, "provider.ts"], { cwd: out, stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(0);
    const m = JSON.parse(run.stdout.toString());
    expect(m.schema).toBe(1);
    expect(m.revision).toMatch(/^[0-9a-f]{40}$/);
    expect(validate(m)).toEqual([]);
    expect(m).toEqual(manifest({ revision: m.revision }));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("the provider skeleton types every optional field a manifest item accepts, and shows a pin and a capability (R2 provider)", () => {
  const skeleton = planAdoption(dir(), {}).files.find((f) => f.path === "scripts/haystack-provider.ts")!.text;
  for (const field of ["kind", "pri", "capability", "file", "line", "said", "date", "section", "owner", "needs", "source"]) expect(skeleton).toMatch(new RegExp(`\\b${field}\\?:`));
  expect(skeleton).toContain("pins.push(");
  expect(skeleton).toContain("capabilities.push(");
  expect(skeleton).toContain('proofs: [{ file:');
});

test("parity that did not run every case does not read as success; a stricter hs is not a blocker (R2 check)", () => {
  const c = (name: string, verdict: ParityRun["cases"][number]["verdict"], why = "x"): ParityRun["cases"][number] => ({ case: name, kind: "source", removed: [], verdict, why });
  const run = (cases: ParityRun["cases"]): ParityRun => ({ schema: 1, at: new Date().toISOString(), revision: "abc1234abc", tool: "t", provider: "native", cases, disagreements: cases.filter((x) => x.verdict === "disagree").length, established: true });
  const partial = renderParity(run([c("unchanged", "agree"), c("missing item", "not run", "no way to remove a item: add [adopt.mutations] missing_item"), c("missing pin", "not run", "add [adopt.mutations] missing_pin")]));
  expect(partial).toContain("? 2 of 3 cases not run (no [adopt.mutations]): parity is incomplete");
  expect(partial).not.toContain("✓ no disagreement");
  expect(renderParity(run([c("unchanged", "agree")]))).toContain("✓ no disagreement");
  const strict = run([c("unchanged", "agree"), c("missing item", "stricter", "hs catches what the native gate misses")]);
  const text = renderParity(strict);
  expect(text).toContain("+ hs catches what the native gate misses (missing item)");
  expect(text).toContain("✓ no disagreement");
  // Promotion reads it as agreed, not as a disagreement.
  const cases = gateReadiness([], [strict]).cases;
  expect(cases.find((x) => x.case === "missing item")).toMatchObject({ seen: true, agreed: true });
});

test("a native gate that misses a deleted row is stricter-hs, not a disagreement (R2 check)", async () => {
  const root = needy('link = ["deps"]\n[adopt.mutations]\nmissing_item = "sed -i.bak /K-2/d notes.md && rm notes.md.bak"');
  writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8").replace('oracle = "sh gate.sh"', 'oracle = "test -f deps/marker.txt"'));
  Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "lax gate"], { cwd: root });
  const r = await parityIn(root);
  expect(r.baseline).toBeUndefined(); // NS-534: the baseline held; established also needs every required case to have run, which this fixture does not give
  expect(r.agreement).toBe(true);
  expect(r.cases.find((c) => c.case === "missing item")).toMatchObject({ verdict: "stricter" });
  expect(r.disagreements).toBe(0);
}, 60_000);

// ── NS-537, NS-538, NS-540: robust adoption (Kyrie, issue #10) ──────────────────────────────────────────────────

const TEST_FILE = "test/haystack-adoption.test.ts";
const repoWith = (files: Record<string, string>) => {
  const root = dir();
  writeFileSync(join(root, "package.json"), files["package.json"] ?? "{}");
  for (const [path, text] of Object.entries(files)) {
    if (path === "package.json") continue;
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
};

test("a repository with a lane file or a CI shard gets no test file, names what it found, and says the workflow validates (NS-540)", () => {
  for (const files of <Record<string, string>[]>[
    { "test/lanes.json": "{}" },
    { ".github/workflows/ci.yml": "jobs:\n  t:\n    strategy:\n      matrix:\n        shard: [1, 2]\n    steps:\n      - run: bun test --shard=${{ matrix.shard }}/2\n" },
    { "package.json": JSON.stringify({ scripts: { test: "bun scripts/test-lane.ts push | xargs bun test" } }) },
    { "bunfig.toml": '[test]\npathIgnorePatterns = ["e2e/**"]\n' },
  ]) {
    const root = repoWith(files);
    const plan = planAdoption(root, { command: "bun p.ts" });
    expect(plan.files.map((f) => f.path)).not.toContain(TEST_FILE);
    expect(plan.topology.length).toBeGreaterThan(0);
    expect(plan.validation).toMatchObject({ where: "workflow", path: ".github/workflows/haystack-shadow.yml" });
    expect(plan.validation.why).toContain("lane or shard");
    expect(plan.notes.join("\n")).toContain("--test-file");
    expect(renderPlan(plan)).toContain("validation lives in: workflow");
    // The workflow does the validating: it runs the provider check.
    expect(plan.files.find((f) => f.path.endsWith("haystack-shadow.yml"))!.text).toContain("hs provider check --name native");
  }
});

test("--test-file writes the test file anyway, saying it changes membership (NS-540)", () => {
  const root = repoWith({ "test/lanes.json": "{}" });
  const plan = planAdoption(root, { command: "bun p.ts", testFile: true });
  expect(plan.files.map((f) => f.path)).toContain(TEST_FILE);
  expect(plan.validation).toMatchObject({ where: "test file", path: TEST_FILE });
  expect(plan.topology.map((t) => t.where)).toContain("test/lanes.json");
});

test("a plain repository keeps today's behaviour: the test file, no topology (NS-540)", () => {
  const root = repoWith({ "src/a.ts": "" });
  const plan = planAdoption(root, { command: "bun p.ts" });
  expect(plan.files.map((f) => f.path)).toEqual([".haystack", TEST_FILE, ".github/workflows/haystack-shadow.yml"]);
  expect(plan.topology).toEqual([]);
  expect(plan.validation).toMatchObject({ where: "test file", path: TEST_FILE });
  expect(renderPlan(plan)).toContain(`validation lives in: test file ${TEST_FILE}`);
  expect(JSON.parse(JSON.stringify(plan)).validation.where).toBe("test file");
  // hs's own workflow step is not itself a topology.
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  writeFileSync(join(root, ".github/workflows/haystack-shadow.yml"), "# shard\n");
  expect(testTopology(root)).toEqual([]);
  // A bunfig with no roots or ignore patterns, and a plain matrix, are not topology either.
  writeFileSync(join(root, "bunfig.toml"), "[test]\nsmol = true\n");
  writeFileSync(join(root, ".github/workflows/ci.yml"), "strategy:\n  matrix:\n    os: [a, b]\n");
  expect(testTopology(root)).toEqual([]);
});

test("the generated test checks the exit status with stderr before parsing, and never rides bun's 5 s default (NS-537)", () => {
  const text = (root: string) => planAdoption(root, { command: "bun p.ts" }).files.find((f) => f.path === TEST_FILE)!.text;
  const plain = text(repoWith({ "src/a.ts": "" }));
  expect(plain).toContain("const TIMEOUT = 60000;");
  expect(plain).toContain("}, TIMEOUT);");
  expect(plain.indexOf("toBe(0)")).toBeLessThan(plain.indexOf("JSON.parse"));
  expect(plain).toContain("stderr");
  expect(plain).toContain("exitCode");
  expect(plain).toContain("timeout: TIMEOUT - 1000");
  // The repository's own timeout: bunfig's, or one passed in its test script.
  expect(text(repoWith({ "bunfig.toml": "[test]\ntimeout = 20000\n" }))).toContain("const TIMEOUT = 20000;");
  expect(text(repoWith({ "package.json": JSON.stringify({ scripts: { test: "bun test --timeout 30000 src" } }) }))).toContain("const TIMEOUT = 30000;");
  expect(testTimeout(repoWith({ "bunfig.toml": '[install]\ntimeout = 5\n[test]\nsmol = true\n' }))).toBeUndefined();
  // And it is valid TypeScript that runs: an hs that fails prints its stderr, not a JSON parse error.
  const root = repoWith({ "src/a.ts": "" });
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "hs"), "#!/bin/sh\necho 'boom: no setup' >&2\nexit 3\n");
  Bun.spawnSync(["chmod", "+x", join(bin, "hs")]);
  mkdirSync(join(root, "test"), { recursive: true });
  writeFileSync(join(root, TEST_FILE), plain);
  const r = Bun.spawnSync([process.execPath, "test", TEST_FILE], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const out = r.stdout.toString() + r.stderr.toString();
  expect(r.exitCode).not.toBe(0);
  expect(out).toContain("exited 3");
  expect(out).toContain("boom: no setup");
  expect(out).not.toContain("JSON Parse error");
}, 60_000);

test("parity reports setup apart from the provider and the gates, in json and in text (NS-538)", async () => {
  const root = needy('link = ["deps"]');
  const r = await parityIn(root);
  const t = r.timings!;
  expect(t.provider_runs).toBeGreaterThan(0);
  expect(t.total_ms).toBeGreaterThanOrEqual(t.setup_ms + t.provider_ms);
  expect(typeof t.setup_ms).toBe("number");
  expect(r.cases.find((c) => c.case === "unchanged")!.hs!.ms).toBeGreaterThan(0);
  expect(r.cases.find((c) => c.case === "unchanged")!.oracle!.ms).toBeGreaterThanOrEqual(0);
  const text = renderParity(r);
  expect(text).toContain("setup (worktree, [adopt] link and setup)");
  expect(text).toContain("provider (");
  expect(JSON.parse(JSON.stringify(r)).timings.setup_ms).toBe(t.setup_ms);
}, 60_000);
test("readiness names an incomplete parity run as a blocker and carries its completeness (NS-534)", () => {
  const p = parity();
  const cases = p.cases.map((c) => (c.case === "missing capability" ? { ...c, verdict: "not run" as const, why: "no way to remove a capability" } : c));
  const r = gateReadiness([], [{ ...p, cases, established: false }], { now: new Date("2026-12-09T09:00:00Z") });
  expect(r.completeness).toEqual({ required: 12, run: 11, not_run: ["missing capability"] });
  expect(r.blockers).toContain("parity incomplete: missing capability not run");
});
