// NS-351 (issue #5): hs provider check says everything wrong with a provider before anything depends on it, and keeps
// nothing. Each test is a small repository whose provider is written with packages/provider, then broken one way.
import { afterAll, expect, test, spyOn } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkProvider, missingHint, readStdout, renderCheck } from "./providercheck.ts";

const PROVIDER = join(import.meta.dir, "../../../packages/provider/src/index.ts");
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A repository with a provider script; `body` runs after `m` (the manifest) is built and may change it. */
function repo(body = "", extra: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "hs-provider-check-"));
  made.push(root);
  writeFileSync(
    join(root, "provide.ts"),
    `import { emit, manifest, revision, note } from ${JSON.stringify(PROVIDER)};
const m: any = manifest({ revision: revision(),
  capabilities: [{ id: "travel", title: "Travel" }],
  items: [{ id: "K-1", what: "roads are continuous", state: "open", capability: "travel" }],
  pins: [{ id: "travel/continuous", capability: "travel", claim: "a road is continuous", holds: true, proofs: [{ file: "spec/travel.feature", test: "continuous" }] }] });
note("reading features");
${body}
emit(m);
`,
  );
  for (const [f, t] of Object.entries(extra)) writeFileSync(join(root, f), t);
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdout: "ignore", stderr: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "one");
  return root;
}

const verdicts = (r: Awaited<ReturnType<typeof checkProvider>>) => Object.fromEntries(r.checks.map((c) => [c.rule, c.verdict]));

test("a provider printing a bare array fails, says so, and points at the wrap shape and the skeleton (NS-479)", async () => {
  const r = await checkProvider(repo('console.log(JSON.stringify([{ id: "X-1" }])); process.exit(0);'), "bun provide.ts", { worktree: false });
  expect(r.outcome).not.toBe("holds");
  const text = JSON.stringify(r);
  expect(text).toContain("bare JSON array of 1 entry");
  expect(text).toContain('\\"schema\\": 1');
  expect(text).toContain("items");
  expect(text).toContain("scripts/haystack-provider.ts");
});

test("a provider written with packages/provider holds every rule, here and from a linked worktree, and nothing is kept (NS-351)", async () => {
  const root = repo();
  const r = await checkProvider(root, "bun provide.ts");
  expect(r.outcome).toBe("holds");
  expect(Object.values(verdicts(r)).every((v) => v === "holds")).toBe(true);
  expect(r.runs.map((x) => x.where)).toEqual(["here", "here", "worktree"]);
  expect(r.counts).toEqual({ items: 1, pins: 1, capabilities: 1 });
  // Nothing accepted, no census, no cache, no worktree left behind.
  expect(existsSync(join(root, ".git", "haystack"))).toBe(false);
  expect(Bun.spawnSync(["git", "worktree", "list"], { cwd: root }).stdout.toString().trim().split("\n")).toHaveLength(1);
});

test("stdout contamination, truncation and a failing process are told apart (NS-351)", async () => {
  const noisy = await checkProvider(repo('console.log("building…");'), "bun provide.ts", { worktree: false });
  expect(verdicts(noisy).stdout).toBe("fails");
  expect(noisy.checks.find((c) => c.rule === "stdout")!.detail[0]).toContain("other output around the manifest");
  expect(verdicts(noisy).summary).toBe("holds"); // the manifest is still read, so its other faults are found too
  expect(noisy.next).toContain("stderr");

  const cut = await checkProvider(repo('process.stdout.write(JSON.stringify(m).slice(0, 60)); process.exit(0);'), "bun provide.ts", { worktree: false });
  expect(cut.checks.find((c) => c.rule === "stdout")!.detail[0]).toContain("truncated or malformed");

  const dead = await checkProvider(repo('process.exit(3);'), "bun provide.ts", { worktree: false });
  expect(verdicts(dead)).toEqual({ process: "fails" });
  expect(dead.checks[0]!.detail[0]).toBe("exited 3");
});

test("identity, summary, reference and proof faults name the identities they concern (NS-351)", async () => {
  const r = await checkProvider(
    repo(`m.items.push({ ...m.items[0] }); m.pins[0].capability = "nowhere"; m.pins[0].proofs = [{ file: "x" }]; m.summary.items = 7; m.revision = "0000000";`),
    "bun provide.ts",
    { worktree: false },
  );
  const v = verdicts(r);
  expect([v.ids, v.summary, v.references, v.proofs, v.revision]).toEqual(["fails", "fails", "fails", "fails", "fails"]);
  expect(r.checks.find((c) => c.rule === "ids")!.ids).toEqual(["K-1"]);
  expect(r.checks.find((c) => c.rule === "references")!.ids).toEqual(["travel/continuous"]);
  expect(r.checks.find((c) => c.rule === "summary")!.detail).toContain("summary says 7 items, the manifest lists 2");
});

test("a provider whose output changes between runs, or that reads outside its checkout, fails by identity (NS-351)", async () => {
  const flaky = await checkProvider(repo(`m.items[0].what = String(Math.random());`), "bun provide.ts", { worktree: false });
  expect(verdicts(flaky).deterministic).toBe("fails");
  expect(flaky.checks.find((c) => c.rule === "deterministic")!.ids).toEqual(["K-1"]);

  // Reads a file that exists only in the main checkout (untracked): from a linked worktree the item disappears.
  const local = repo(`if (require("node:fs").existsSync("local.txt")) m.items.push({ id: "K-2", what: "only here", state: "open" });`);
  writeFileSync(join(local, "local.txt"), "x");
  const r = await checkProvider(local, "bun provide.ts");
  expect(verdicts(r).worktree).toBe("fails");
  expect(r.checks.find((c) => c.rule === "worktree")!.ids).toEqual(["K-2"]);
});

test("stdout is read strictly: one JSON value and only whitespace around it (NS-351)", () => {
  expect(readStdout('{"a":1}\n')).toEqual({ value: { a: 1 } });
  expect(readStdout("").problem).toBe("printed nothing on stdout");
  expect(readStdout('note\n{"a":1}').problem).toContain('"note"');
});

test("the worktree run is prepared by [adopt] link and setup, and says what is missing when it is not (NS-476)", async () => {
  const make = () => {
    const root = repo('require("node:fs").readFileSync("deps/marker.txt");');
    mkdirSync(join(root, "deps"));
    writeFileSync(join(root, "deps/marker.txt"), "x");
    writeFileSync(join(root, ".gitignore"), "deps/\n");
    Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "add", ".gitignore"], { cwd: root });
    Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "ignore"], { cwd: root });
    return root;
  };
  const bare = await checkProvider(make(), "bun provide.ts");
  expect(verdicts(bare).worktree).toBe("fails");
  const linked = await checkProvider(make(), "bun provide.ts", { adopt: { link: ["deps"] } });
  expect(verdicts(linked).worktree).toBe("holds");
  const setup = await checkProvider(make(), "bun provide.ts", { adopt: { setup: "mkdir deps && echo x > deps/marker.txt" } });
  expect(verdicts(setup).worktree).toBe("holds");
  const broken = await checkProvider(make(), "bun provide.ts", { adopt: { link: ["nope"] } });
  expect(broken.checks.find((c) => c.rule === "worktree")!.detail.join(" ")).toContain("no nope in the main checkout");
}, 60_000);

test("a worktree missing a dependency gets the link advice (NS-476)", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-hint-"));
  made.push(root);
  expect(missingHint(root)).toContain("[adopt] setup");
  mkdirSync(join(root, "node_modules"));
  expect(missingHint(root)).toContain('link = ["node_modules"]');
  expect(missingHint(root, { link: ["node_modules"] })).toContain("link the directory that holds it too");
});

test("provider check judges state words as hs verify does: one grouped line, the same fix, and [register] states clears it (R2 provider)", async () => {
  const body = `m.items = ["K-1", "K-2", "K-3", "K-4"].map((id) => ({ id, what: "w", state: "reference" })); m.summary = undefined;`;
  const root = repo(body);
  const r = await checkProvider(root, "bun provide.ts", { worktree: false, name: "native" });
  expect(r.outcome).toBe("fails");
  const items = r.checks.find((c) => c.rule === "items")!;
  expect(items.verdict).toBe("fails");
  expect(items.detail).toHaveLength(1);
  expect(items.detail[0]).toContain('4 items have unknown state "reference", e.g. K-1, K-2, K-3');
  expect(items.detail[0]).toContain('[register] states = { closed = ["reference"] }');
  expect(r.next).toContain('[register] states = { closed = ["reference"] }');
  const ok = await checkProvider(root, "bun provide.ts", { worktree: false, name: "native", register: { states: { closed: ["reference"] } } });
  expect(verdicts(ok).items).toBe("holds");
});

test("a manifest item named priority, which hs does not read, is a fault that names pri (R2 provider)", async () => {
  const r = await checkProvider(repo(`m.items[0].priority = "S1"; m.summary = undefined;`), "bun provide.ts", { worktree: false });
  expect(r.checks.find((c) => c.rule === "items")!.detail[0]).toContain('"priority" is not a field; priority is "pri"');
});

test("a missing path is told from a missing package: uncommitted, generated, or a package (R2 check)", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-hint-path-"));
  made.push(root);
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdout: "ignore", stderr: "ignore" });
  git("init", "-q");
  writeFileSync(join(root, ".gitignore"), "data/generated/\n");
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { postinstall: "bash scripts/bootstrap-artifacts.sh" } }));
  git("add", "-A");
  git("commit", "-qm", "one");
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "scripts/haystack-provider.ts"), "");
  mkdirSync(join(root, "data/generated"), { recursive: true });
  writeFileSync(join(root, "data/generated/abilities.json"), "{}");
  mkdirSync(join(root, "node_modules"));

  // (a) untracked in the main checkout: commit it, not link node_modules
  const a = missingHint(root, { link: ["node_modules"] }, 'error: Module not found "scripts/haystack-provider.ts"');
  expect(a).toContain("scripts/haystack-provider.ts is not committed, so the worktree does not have it: commit it, or run provider check --no-worktree");
  expect(a).not.toContain("node_modules");
  // (b) git-ignored and generated: propose package.json's postinstall
  const b = missingHint(root, { link: ["node_modules"] }, "Cannot find module '../../data/generated/abilities.json' from 'x.ts'");
  expect(b).toContain("is generated");
  expect(b).toContain('[adopt] setup = "bash scripts/bootstrap-artifacts.sh"');
  expect(b).not.toContain("node_modules");
  expect(missingHint(root, { setup: "true" }, "Cannot find module '../../data/generated/abilities.json'")).toContain("make setup generate it");
  // (c) a package keeps the node_modules advice
  expect(missingHint(root, { link: ["node_modules"] }, "Cannot find package 'deem' from 'x.ts'")).toContain("node_modules is linked");
  expect(missingHint(root, undefined, "Cannot find module 'deem'")).toContain("add [adopt] link");
});

test("the check reports setup apart from the provider's own runs, and the total (NS-538)", async () => {
  const root = repo();
  const here = await checkProvider(root, "bun provide.ts", { worktree: false });
  expect(here.timings.setup_ms).toBe(0);
  expect(here.timings.provider_ms).toBe(here.runs.reduce((a, r) => a + r.ms, 0));
  expect(here.timings.total_ms).toBeGreaterThanOrEqual(here.timings.provider_ms);
  const there = await checkProvider(root, "bun provide.ts", { adopt: { setup: "sleep 0.3" } });
  expect(there.timings.setup_ms).toBeGreaterThanOrEqual(300);
  expect(renderCheck(there)).toContain("setup (worktree, [adopt] link and setup)");
  expect(JSON.parse(JSON.stringify(there)).timings).toHaveProperty("total_ms");
}, 60_000);

test("the parts of a check's time never add up to more than its total (NS-717)", async () => {
  // A clock on which every run takes 1.6 ms and nothing passes between runs: rounding each run up made the parts exceed the total.
  let calls = 0;
  let at = 0;
  const clock = spyOn(performance, "now").mockImplementation(() => (calls++ % 2 === 0 && calls > 1 ? (at += 1.6) : at));
  try {
    const { timings, runs } = await checkProvider(repo(), "bun provide.ts", { worktree: false });
    expect(runs.length).toBeGreaterThan(1);
    expect(timings.provider_ms).toBeGreaterThan(0);
    expect(timings.setup_ms + timings.provider_ms).toBeLessThanOrEqual(timings.total_ms);
  } finally {
    clock.mockRestore();
  }
}, 60_000);

test("a file it reads that its inputs do not name is said, one that git ignores first; what is declared, and a run without inputs, is not (NS-1051)", async () => {
  const body = 'const fs = require("node:fs"); fs.readFileSync("a.txt"); fs.readFileSync("spec.txt"); fs.readFileSync("node_modules/.cache/last.json"); fs.existsSync("node_modules/.cache/next.json"); fs.existsSync("tried.txt");';
  const root = repo(body, { "a.txt": "a", "spec.txt": "s", ".gitignore": "node_modules\n.env*\n" }); // bun asks for .env itself: not there, it is not said (NS-1056)
  mkdirSync(join(root, "node_modules/.cache"), { recursive: true });
  writeFileSync(join(root, "node_modules/.cache/last.json"), "{}");
  const of = async (inputs?: string[]) => (await checkProvider(root, "bun provide.ts", { worktree: false, inputs })).checks.find((c) => c.rule === "inputs");
  expect(await of(["spec.txt"])).toEqual({ rule: "inputs", verdict: "unknown", detail: [
    "reads node_modules/.cache/last.json, which git does not track and inputs do not name: when it changes, the old answer stands",
    "reads node_modules/.cache/next.json (not there now), which git does not track and inputs do not name: when it changes, the old answer stands",
    "reads a.txt, which inputs do not name: an edit is not seen before it is committed",
  ] });
  expect(await of(["*.txt", "node_modules/.cache/*.json"])).toEqual({ rule: "inputs", verdict: "holds", detail: [] });
  expect(await of()).toBeUndefined();
});

test("a provider that is no bun program cannot be followed, and that is said (NS-1051)", async () => {
  const root = repo();
  writeFileSync(join(root, "kept.json"), Bun.spawnSync(["bun", "provide.ts"], { cwd: root }).stdout);
  expect((await checkProvider(root, "cat kept.json", { worktree: false, inputs: ["kept.json"] })).checks.find((c) => c.rule === "inputs")).toMatchObject({ verdict: "unknown", detail: [expect.stringContaining("only a bun program")] });
});
