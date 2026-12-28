import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerRule } from "./gate-register.ts";
import { loadHandlers } from "./handlers.ts";
import type { Item } from "./register.ts";

loadHandlers(); // gate and verify are run by name through execute()

const BIN = join(import.meta.dir, "../../../bin/haystack");

function hs(root: string, ...args: string[]) {
  const p = Bun.spawnSync(["bun", BIN, "--root", root, ...args], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "" } });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}

const item = (over: Partial<Item>) => ({ id: "X-1", what: "w", kind: "defect", state: "open", pri: "P2", ...over }) as Item;

test("register rules: no open P0|P1|<kind> [in <capability>]", () => {
  const items = [
    item({ id: "A", pri: "P0", capability: "security/auth" }),
    item({ id: "B", pri: "P1", kind: "requirement", capability: "slugify" }),
    item({ id: "C", pri: "P0", state: "closed" }),
  ];
  expect(registerRule("no open P0", items).map((i) => i.id)).toEqual(["A"]);
  expect(registerRule("no open P1 in security", items)).toEqual([]);
  expect(registerRule("no open P0 in security", items).map((i) => i.id)).toEqual(["A"]);
  expect(registerRule("no open requirement", items).map((i) => i.id)).toEqual(["B"]);
  expect(() => registerRule("fewer than 3 P1", items)).toThrow("unknown register rule");
});

test("haystack gate lists gates, runs one requirement by requirement, and verify is the default gate", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-gate-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(
      join(root, "docs/register.md"),
      "# Register\n\n| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| T-1 | slugify drops unicode | defect | open | P1 | slugify |\n",
    );
    await Bun.write(
      join(root, ".haystack"),
      `[register]
sources = ["docs/register.md"]

[support.ok]
command = "true"

[pin.slugify-ascii]
command = "true"

[pin.slugify-unicode]
command = "false"

[ratchet.todos]
command = "echo 2"
baseline = "todos.json"
compare = "nonincreasing"

[measure.lines]
command = "echo 120"

[gate.release]
description = "What must hold to cut a release"
requires = ["ratchet:todos", "measure:lines <= 100", "register: no open P1", "repo:ok", "pin:slugify-a*"]

[gate.small]
requires = ["measure:lines < 200", "repo:ok", "register: no open P0", "pin:slugify-a*"]

[ratchet.tests_app]
command = "echo 5"
baseline = "tests_app.json"
compare = "nondecreasing"

[gate.app]
requires = ["ratchet: *_app"]

[gate.nothing]
requires = ["ratchet: *_none"]
`,
    );
    await Bun.write(join(root, "todos.json"), JSON.stringify({ value: 3 }));
    await Bun.write(join(root, "tests_app.json"), JSON.stringify({ value: 4 }));

    const list = hs(root, "gate");
    expect(list.code).toBe(0);
    expect(list.out).toContain("verify       lint, pins, ratchets");
    expect(list.out).toContain("release");

    const release = hs(root, "gate", "release");
    expect(release.code).toBe(1);
    expect(release.out).toContain("✓ held: ratchet:todos");
    expect(release.out).toContain("✗ measure:lines <= 100");
    expect(release.out).toContain("lines = 120");
    expect(release.out).toContain("(T-1)");
    expect(release.out).toContain("an open P1 defect");
    expect(release.out).toContain("repo:ok · pin:slugify-a*");

    expect(hs(root, "gate", "small").code).toBe(0);
    expect(hs(root, "gate", "nope").code).not.toBe(0);
    // A ratchet requirement takes a glob, as a pin's does: an app's own ratchets (NS-342); one that matches none fails.
    const app = hs(root, "gate", "app");
    expect(app.code).toBe(0);
    expect(app.out).not.toContain("todos");
    expect(hs(root, "gate", "nothing").out).toContain("no ratchet matches *_none");

    // Without [gate.verify], verify means lint, pins, ratchets: the failing pin fails it.
    expect(hs(root, "verify").out).toContain("✗ pin slugify-unicode");
    // A [gate.verify] replaces that default.
    await Bun.write(join(root, ".haystack"), `${await Bun.file(join(root, ".haystack")).text()}\n[gate.verify]\nrequires = ["ratchets"]\n`);
    const verify = hs(root, "verify");
    expect(verify.code).toBe(0);
    expect(verify.out).not.toContain("slugify-unicode");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("priority rules count work items, never initiatives", async () => {
  const { registerRule } = await import("./gate-register.ts");
  const base = { what: "x", state: "open", needs: [], section: "", source: "r.md", line: 1 };
  const items = [
    { ...base, id: "I-0", kind: "initiative", pri: "P0" },
    { ...base, id: "A-1", kind: "defect", pri: "P0" },
  ] as Parameters<typeof registerRule>[1];
  expect(registerRule("no open P0", items).map((i) => i.id)).toEqual(["A-1"]);
  expect(registerRule("no open initiative", items).map((i) => i.id)).toEqual(["I-0"]);
});

test("a verify gate written by hand keeps boundaries only by asking, and lint says when it does not", async () => {
  const { mkdtempSync, rmSync, writeFileSync, mkdirSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "hs-gate-boundaries-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    mkdirSync(join(root, "core"));
    mkdirSync(join(root, "ui"));
    writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a thing | defect | open | P1 |\n");
    writeFileSync(join(root, "ui/view.ts"), "export const v = 1;\n");
    writeFileSync(join(root, "core/a.ts"), 'import { v } from "../ui/view.ts";\nexport const a = v;\n');
    const boundary = { layers: { modules: { core: "core/**", ui: "ui/**" }, allow: { core: [], ui: ["core"] } } };
    const config = (requires: string[]) => ({ register: { sources: ["register.md"] }, boundary, gate: { verify: { requires } } }) as never;
    const ctx = (requires: string[]) => ({ root, runner: "test", revision: "abc1234", config: config(requires) });
    const { runGate } = await import("./gate.ts");
    const kept = await runGate(ctx(["lint", "boundaries"]), "verify");
    expect(kept.passed).toBe(false);
    expect(kept.failures[0]).toContain("boundaries: layers: core/a.ts");
    expect(kept.evidence.verdicts[1]).toMatchObject({ rule: "boundaries", outcome: "fails", evidence: ["boundary:layers"] });
    expect((await runGate(ctx(["boundary:layers"]), "verify")).passed).toBe(false);
    const { lint } = await import("./lint.ts");
    expect((await lint(root, config(["lint"]))).warnings.map((w) => w.rule)).toContain("verify-drops-boundaries");
    expect((await lint(root, config(["lint", "boundaries"]))).warnings.map((w) => w.rule)).not.toContain("verify-drops-boundaries");
    // Either verify path gives needle's watch list.
    const { execute } = await import("./execute.ts");
    const r = await execute(ctx(["lint"]), { run: "w1", capability: "verify" }, () => {});
    expect((r.outputs as { attention: { id: string }[] }).attention.map((a) => a.id)).toEqual(["X-1"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("gate mode: fail-fast never runs what follows the first failure; collect runs all (NS-361)", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-failfast-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(join(root, "docs/register.md"), "# Register\n\n| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n");
    const config = () => `[register]
sources = ["docs/register.md"]

[support.first]
command = "true"

[support.second]
command = "test -f ${"$"}{PWD}/fixed"

[support.third]
command = "touch third-ran"

[gate.collect]
requires = ["repo:first", "repo:second", "repo:third"]

[gate.fast]
mode = "fail-fast"
requires = ["repo:first", "repo:second", "repo:third"]
`;
    await Bun.write(join(root, ".haystack"), config());
    const sentinel = join(root, "third-ran");

    const all = hs(root, "gate", "collect");
    expect(all.code).toBe(1);
    expect(all.out).toMatch(/✗ repo:second failed[\s\S]*✓ held: repo:first · repo:third/);
    expect(await Bun.file(sentinel).exists()).toBe(true);
    await rm(sentinel);

    // This test is about fail-fast, not run order: before each fail-fast run, forget the times earlier runs recorded, so
    // the tasks run as declared (NS-525 reorders by recorded time; under load, a few ms of noise between `true` and `test -f` decides).
    const forget = () => rm(join(root, ".git", "haystack", "durations.json"), { force: true });
    await forget();
    const fast = hs(root, "gate", "fast");
    expect(fast.code).toBe(1);
    expect(fast.out).toMatch(/✗ repo:second failed[\s\S]*repo:third was not run[\s\S]*✓ held: repo:first/);
    expect(await Bun.file(sentinel).exists()).toBe(false); // the third task was never spawned

    // --json is a stream of events ending in the receipt, whose outputs are the gate result.
    await forget();
    const receipt = JSON.parse(hs(root, "gate", "fast", "--json").out.trim().split("\n").at(-1)!);
    expect(receipt.status).toBe("failed");
    const outputs = receipt.outputs;
    const reqs = outputs.requirements as { requirement: string; outcome: string; notRun?: boolean; blockedBy?: string; detail: string[] }[];
    expect(reqs.map((r) => r.outcome)).toEqual(["holds", "fails", "unknown"]);
    expect(reqs[2]).toMatchObject({ requirement: "repo:third", notRun: true, blockedBy: "repo:second", detail: ["blocked by repo:second"] });
    expect(outputs.passed).toBe(false);
    expect(outputs.failures.join("\n")).not.toContain("blocked");
    expect(outputs.evidence.verdicts[2]).toMatchObject({ outcome: "unknown", causes: ["blocked"], explanation: ["blocked by repo:second"] });
    expect(await Bun.file(sentinel).exists()).toBe(false);

    // Fix the second requirement: the third runs and the gate holds.
    await Bun.write(join(root, "fixed"), "");
    expect(hs(root, "gate", "fast").code).toBe(0);
    expect(await Bun.file(sentinel).exists()).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// NS-395: verify is one gate. hs verify, the kernel's verify op and the receipts judge the same requirements.
async function kernelVerify(root: string, args: Record<string, unknown> = {}) {
  const p = Bun.spawn(["bun", BIN, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: "" } });
  p.stdin.write(`${JSON.stringify({ id: 1, op: "verify", args })}\n`);
  p.stdin.end();
  const line = (await new Response(p.stdout).text()).trim().split("\n")[0]!;
  await p.exited;
  return JSON.parse(line).result as { outcome: string; verdicts: { rule: string; outcome: string; explanation: string[] }[] };
}

test("verify is one gate: with [gate.verify] hs verify and the kernel name the same rules; run:false judges a command requirement unknown, run:true and --pure run it", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-onegate-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(join(root, "docs/register.md"), "# Register\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n| T-1 | a thing | defect | closed | P2 |\n");
    await Bun.write(join(root, ".haystack"), `[register]\nsources = ["docs/register.md"]\n\n[support.test]\ncommand = "touch ran-it"\npermissions = ["repository:write"]\n\n[gate.verify]\nrequires = ["lint", "repo:test"]\n`);
    const ran = () => Bun.file(join(root, "ran-it")).exists();

    // The kernel's default is judge-only: not dropped, not run: unknown, naming the command.
    const kernel = await kernelVerify(root);
    expect(kernel.verdicts.map((v) => v.rule)).toEqual(["lint", "repo:test"]);
    expect(kernel.outcome).toBe("unknown");
    expect(kernel.verdicts[1]!.outcome).toBe("unknown");
    expect(kernel.verdicts[1]!.explanation.join(" ")).toContain("touch ran-it");
    expect(await ran()).toBe(false);

    // --pure means no local state, not no commands: CI runs it, and it observes.
    const cli = JSON.parse(hs(root, "verify", "--pure", "--json").out.trim().split("\n").at(-1)!).outputs.evidence;
    expect(cli.verdicts.map((v: { rule: string }) => v.rule)).toEqual(["lint", "repo:test"]);
    expect(await ran()).toBe(true);
    await rm(join(root, "ran-it"));

    const kernelRun = await kernelVerify(root, { run: true });
    expect(kernelRun.verdicts.map((v) => v.rule)).toEqual(["lint", "repo:test"]);
    expect(kernelRun.verdicts.map((v) => v.outcome)).toEqual(cli.verdicts.map((v: { outcome: string }) => v.outcome));
    expect(await ran()).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("verify without [gate.verify]: the kernel and hs verify keep the built-in rule names", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-onegate-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(join(root, "docs/register.md"), "# Register\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n| T-1 | a thing | defect | closed | P2 |\n");
    await Bun.write(join(root, ".haystack"), `[register]\nsources = ["docs/register.md"]\n`);
    const cli = JSON.parse(hs(root, "verify", "--pure", "--json").out.trim().split("\n").at(-1)!).outputs.evidence;
    const kernel = await kernelVerify(root);
    const names = ["register", "pins", "ratchets", "boundaries"];
    expect(kernel.verdicts.map((v) => v.rule)).toEqual(names);
    expect(cli.verdicts.map((v: { rule: string }) => v.rule)).toEqual(names);
    expect(kernel.outcome).toBe("holds");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// NS-421: a register file committed and then deleted leaves nothing in the faults; the absence claim is still not known.
async function twoFileRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "hs-partial-"));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  git("init", "-q");
  const table = (row: string) => `| id | what | kind | state | pri |\n|---|---|---|---|---|\n${row}\n`;
  await Bun.write(join(root, "a.md"), table("| A-1 | fine | defect | open | P2 |"));
  await Bun.write(join(root, "b.md"), table("| B-1 | the stop | defect | open | P0 |"));
  await Bun.write(join(root, ".haystack"), `[register]\nsources = ["a.md", "b.md"]\n\n[gate.verify]\nrequires = ["register: no open P0"]\n`);
  git("add", "-A");
  git("commit", "-qm", "init");
  return root;
}

test("NS-421: a committed register source that is gone makes 'no open P0' unknown, with no lint requirement", async () => {
  const root = await twoFileRepo();
  try {
    expect(hs(root, "verify", "--pure").out).toContain("B-1");
    await rm(join(root, "b.md"));
    const v = hs(root, "gate", "verify");
    expect(v.code).not.toBe(0);
    expect(v.out).toContain("b.md");
    expect(v.out).toContain("git checkout");
    const json = JSON.parse(hs(root, "register", "--json").out);
    expect(json.partial).toEqual([expect.objectContaining({ source: "b.md", why: "missing" })]);
    expect(hs(root, "register").out).toContain("PARTIAL: b.md is missing");
    expect(hs(root, "register", "--by", "pri").out).toContain("PARTIAL: b.md");
    const a = hs(root, "attention");
    expect(a.out).toContain("b.md is missing");
    expect(a.out).not.toContain("nothing needs you");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("NS-421: a source never created is a new register, and a P0 in what remains still fails", async () => {
  const root = await twoFileRepo();
  try {
    await Bun.write(join(root, ".haystack"), `[register]\nsources = ["a.md", "never.md"]\n\n[gate.verify]\nrequires = ["register: no open P0"]\n`);
    expect(JSON.parse(hs(root, "register", "--json").out).partial).toBeUndefined();
    expect(hs(root, "gate", "verify").code).toBe(0);
    await Bun.write(join(root, ".haystack"), `[register]\nsources = ["a.md", "b.md"]\n\n[gate.verify]\nrequires = ["register: no open P0"]\n`);
    await rm(join(root, "a.md"));
    const v = hs(root, "gate", "verify");
    expect(v.code).not.toBe(0);
    expect(v.out).toContain("(B-1)");
    expect(v.out).toContain("an open P0 defect");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("NS-441: a support task with cache_inputs is reused at the same digest, and only a pass is", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-gate-cache-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(join(root, "in.txt"), "one");
    await Bun.write(join(root, "mode"), "pass");
    // `plain` declares no cache_inputs, so it always runs; `inputs` there would be parameters, not a cache key.
    await Bun.write(
      join(root, ".haystack"),
      `[support.keyed]
command = "echo x >> keyed.count; test \\"$(cat mode)\\" = pass"
cache_inputs = ["in.txt"]

[support.plain]
command = "echo x >> plain.count"

[gate.k]
requires = ["repo:keyed"]

[gate.p]
requires = ["repo:plain"]

[gate.f]
requires = ["repo:keyed"]
fresh = true
`,
    );
    const runs = async (f: string) => ((await Bun.file(join(root, f)).text().catch(() => "")).match(/x/g) ?? []).length;
    const gate = (name: string, ...more: string[]) => hs(root, "gate", name, ...more);
    expect(gate("k").code).toBe(0);
    expect(await runs("keyed.count")).toBe(1);
    const again = gate("k");
    expect(again.code).toBe(0);
    expect(await runs("keyed.count")).toBe(1); // reused: the command did not run
    const verdict = hs(root, "gate", "k", "--json").out;
    expect(verdict).toMatch(/cached \(digest [^,]+, at /);
    expect(await runs("keyed.count")).toBe(1);
    // --fresh runs it again.
    expect(gate("k", "--fresh").code).toBe(0);
    expect(await runs("keyed.count")).toBe(2);
    // A gate that asks for fresh evidence runs it too, whatever is kept (NS-298).
    expect(gate("f").code).toBe(0);
    expect(await runs("keyed.count")).toBe(3);
    // A changed input runs it again.
    await Bun.write(join(root, "in.txt"), "two");
    expect(gate("k").code).toBe(0);
    expect(await runs("keyed.count")).toBe(4);
    // A failure is not kept: once it fails, the next gate runs again (and does not reuse the earlier pass).
    await Bun.write(join(root, "in.txt"), "three");
    await Bun.write(join(root, "mode"), "fail");
    expect(gate("k").code).not.toBe(0);
    expect(gate("k").code).not.toBe(0);
    expect(await runs("keyed.count")).toBe(6);
    // No key: always runs.
    expect(gate("p").code).toBe(0);
    expect(gate("p").code).toBe(0);
    expect(await runs("plain.count")).toBe(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("baselines are updated from the pass a gate has just earned: the census is written after the suite is asked, not before (NS-701)", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-gate-reuse-"));
  try {
    const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
    git("init", "-q");
    const rows = (...ids: string[]) => Bun.write(join(root, "r.md"), `| id | what | kind | state | pri |\n|---|---|---|---|---|\n${ids.map((i) => `| ${i} | a thing | defect | open | P2 |`).join("\n")}\n`);
    await rows("A-1");
    await Bun.write(join(root, "census.json"), JSON.stringify({ items: ["A-1"], capabilities: [], pins: [] }));
    await Bun.write(join(root, "suite.json"), '{ "value": 1 }');
    await Bun.write(join(root, ".gitignore"), "runs\n");
    await Bun.write(join(root, ".haystack"), `[register]\nsources = ["r.md"]\ncensus = "census.json"\n\n[support.suite]\ncommand = "echo x >> runs; echo 7 pass"\nshell = true\ncache_inputs = ["**", "!runs"]\n\n[ratchet.suite]\nfrom = "repo:suite"\npattern = "(\\\\d+) pass"\nbaseline = "suite.json"\ncompare = "nondecreasing"\n\n[gate.g]\nrequires = ["repo:suite"]\n`);
    git("add", "-A");
    git("commit", "-qm", "start");
    const runs = async () => (await Bun.file(join(root, "runs")).text()).trim().split("\n").length;
    await rows("A-1", "A-2");
    expect(hs(root, "gate", "g").code).toBe(0);
    const said = hs(root, "ratchets", "--update");
    expect(said.out).toContain("census identities: +1");
    expect(said.out).toContain("suite: 1 → 7");
    expect(await runs()).toBe(1);
    // Two trees worked on in turn each keep their pass.
    expect(hs(root, "gate", "g").code).toBe(0);
    expect(await runs()).toBe(2);
    await rows("A-1", "A-2", "A-3");
    expect(hs(root, "gate", "g").code).toBe(0);
    await rows("A-1", "A-2");
    expect(hs(root, "gate", "g").code).toBe(0);
    expect(await runs()).toBe(3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a misconfigured requirement is cause config, unknown, and names the nearest valid name (NS-393)", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-gate-config-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(join(root, "docs/register.md"), "# Register\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n| T-1 | a | defect | closed | P2 |\n");
    await Bun.write(
      join(root, ".haystack"),
      `[register]
sources = ["docs/register.md"]

[pin.slugify-ascii]
command = "true"

[ratchet.todos]
command = "echo 2"
baseline = "todos.json"
compare = "nonincreasing"

[gate.typos]
requires = ["pin:nosuch/*", "ratchet:todoz", "boundary:nope", "measure:nope < 3", "repo:nope", "frobnicate", "pin:slugify-ascii"]
`,
    );
    await Bun.write(join(root, "todos.json"), JSON.stringify({ value: 3 }));
    const r = hs(root, "gate", "typos", "--json");
    expect(r.code).toBe(1);
    const receipt = JSON.parse(r.out.trim().split("\n").filter((l) => l.includes('"type":"receipt"')).at(-1)!);
    const verdicts = receipt.outputs.evidence.verdicts as { rule: string; outcome: string; causes?: string[]; explanation: string[] }[];
    for (const rule of ["pin:nosuch/*", "ratchet:todoz", "boundary:nope", "measure:nope < 3", "repo:nope", "frobnicate"]) {
      const v = verdicts.find((x) => x.rule === rule)!;
      expect([rule, v.outcome, v.causes]).toEqual([rule, "unknown", ["config"]]);
    }
    expect(verdicts.find((x) => x.rule === "ratchet:todoz")!.explanation.join(" ")).toContain("ratchet:todos");
    expect(verdicts.find((x) => x.rule === "pin:slugify-ascii")!.outcome).toBe("holds");
    // Unknown is not failed: the receipt says so, and the exit code stays 1 (fail closed).
    expect(receipt.status).toBe("unknown");

    // hs lint checks every gate's requirements before any run, with the nearest name.
    const lint = hs(root, "lint");
    expect(lint.code).toBe(1);
    expect(lint.out).toContain("[gate.typos]");
    expect(lint.out).toContain("did you mean ratchet:todos");
    expect(lint.out).toContain("pin:nosuch/*");
    expect(lint.out).toContain("frobnicate");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a provider's ratchet (PROVIDER/NAME) is not a typo to lint while that provider is declared; an undeclared provider's is", async () => {
  const { requirementProblem } = await import("./requirements.ts");
  const have = { pin: [], ratchet: ["todos"], measure: [], boundary: [], support: [], provider: ["specs"] };
  expect(requirementProblem("ratchet:specs/route_lines", have)).toBeUndefined();
  expect(requirementProblem("ratchet:specs/*", have)).toBeUndefined();
  expect(requirementProblem("ratchet:other/route_lines", have)).toContain("no ratchet matches other/route_lines");
  expect(requirementProblem("ratchet:todoz", have)).toContain("did you mean ratchet:todos");
});

test("NS-497: lint:strict fails a gate on a lint warning that plain lint lets pass", async () => {
  const { mkdtempSync, rmSync, writeFileSync, mkdirSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "hs-gate-strict-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    mkdirSync(join(root, "core"));
    writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a thing | defect | open | P1 |\n");
    writeFileSync(join(root, "core/a.ts"), "export const a = 1;\n");
    // A verify gate that drops boundaries while one is declared: a lint warning, not an error.
    const boundary = { layers: { modules: { core: "core/**" }, allow: { core: [] } } };
    const config = (requires: string[]) => ({ register: { sources: ["register.md"] }, boundary, gate: { verify: { requires: ["lint"] }, release: { requires } } }) as never;
    const ctx = (requires: string[]) => ({ root, runner: "test", revision: "abc1234", config: config(requires) });
    const { runGate } = await import("./gate.ts");
  const { requirementProblem } = await import("./requirements.ts");
    expect((await runGate(ctx(["lint"]), "release")).passed).toBe(true);
    const strict = await runGate(ctx(["lint:strict"]), "release");
    expect(strict.passed).toBe(false);
    expect(strict.failures.join("\n")).toContain("verify");
    expect(requirementProblem("lint:strict", { pin: [], ratchet: [], measure: [], boundary: [], support: [] })).toBeUndefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
