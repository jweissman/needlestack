// NS-476 acceptance (second-hand): hs adopt parity judges only a working baseline. Written from the item and
// docs/adopt.md + docs/haystack/provider-gate.md, driving the real CLI in a temp git repository.

import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = new URL("..", import.meta.url).pathname;
const HS = join(REPO, "bin/hs");
const PROVIDE = "bun scripts/haystack.ts provide";
const ORACLE = "bun scripts/haystack.ts verify --json";
const MUTATION = `bun -e 'const f = "doc/feature-map.json"; const m = await Bun.file(f).json(); m.capabilities = m.capabilities.filter((c) => c.id !== "accounts"); await Bun.write(f, JSON.stringify(m))'`;

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function run(cwd: string, ...args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, HAYSTACK_RUNNER: "local:test", TZ: "UTC" };
  for (const k of ["HAYSTACK_SESSION", "HAYSTACK_TELEMETRY", "NEEDLE_JOB"]) delete env[k];
  const p = Bun.spawn([process.execPath, HS, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr, all: stdout + stderr, json: () => JSON.parse(stdout) };
}

/** A repository whose provider and native gate both import a package from a git-ignored node_modules. */
async function repo(adopt: string) {
  const root = mkdtempSync(join(tmpdir(), "ns476-"));
  dirs.push(root);
  cpSync(join(REPO, "examples/ledger"), root, { recursive: true });
  const script = join(root, "scripts/haystack.ts");
  // Both the provider and the native gate need the dependency, as Kyrie's do ("Cannot find package deem").
  writeFileSync(script, readFileSync(script, "utf8").replace("const mode = process.argv[2];", 'await import(HELPERS);\nconst mode = process.argv[2];'));
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  mkdirSync(join(root, "node_modules"), { recursive: true });
  symlinkSync(REPO, join(root, "node_modules/needlestack"));
  const git = (...a: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.email=t@example.invalid", "-c", "user.name=t", ...a], { cwd: root });
    if (r.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  };
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  const args = ["adopt", "provider", "--command", PROVIDE, "--oracle", ORACLE, "--inputs", "doc/** features/** scripts/** src/**", "--apply"];
  const a = await run(root, ...args);
  expect(a.code, a.all).toBe(0);
  // Keep what adoption wrote (the oracle), replace only its link/setup lines with this case's.
  const cfg = readFileSync(join(root, ".haystack"), "utf8").split("\n").filter((l) => !/^\s*#?\s*(link|setup)\s*=/.test(l)).join("\n");
  expect(cfg).toContain("[adopt]");
  expect(cfg).toContain("oracle");
  writeFileSync(join(root, ".haystack"), `${cfg.replace(/^\[adopt\]\n/m, `[adopt]\n${adopt}\n`)}\n[adopt.mutations]\nmissing_capability = ${JSON.stringify(MUTATION)}\n`);
  const v = await run(root, "verify");
  expect(v.code, v.all).toBe(0);
  expect((await run(root, "ratchets", "--update")).code).toBe(0);
  git("add", "-A");
  git("commit", "-qm", "adopt");
  return root;
}

const verdicts = (j: any) => Object.fromEntries(j.cases.map((c: any) => [c.case, c.verdict]));

describe("NS-476: parity judges only a working baseline", () => {
  test("1. no link/setup: parity not established, exits nonzero, judges nothing, names why", async () => {
    const root = await repo("");
    const r = await run(root, "adopt", "parity");
    expect(r.code, r.all).not.toBe(0);
    expect(r.all.toLowerCase()).not.toContain("no disagreement");
    expect(r.all.toLowerCase()).toContain("parity not established");
    expect(r.all).toMatch(/Cannot find (package|module)/i);
    expect(r.all).toContain("needlestack");
    expect(r.all).not.toMatch(/\bagree\b(?!ment)/);
    const j = await run(root, "adopt", "parity", "--json");
    expect(j.code).not.toBe(0);
    const v = verdicts(j.json());
    expect(v.unchanged).not.toBe("agree");
    for (const [name, verdict] of Object.entries(v)) expect(verdict, name).not.toBe("agree");
    expect(v["missing capability"]).not.toBe("agree");
    // Nothing leaked into the repository.
    expect(Bun.spawnSync(["git", "status", "--porcelain"], { cwd: root }).stdout.toString()).toBe("");
  }, 120_000);

  test("2. [adopt] link naming the directory: parity established, a mutation agrees", async () => {
    const root = await repo(`link = ["node_modules"]`);
    const r = await run(root, "adopt", "parity", "--json");
    expect(r.code, r.all).toBe(0);
    const v = verdicts(r.json());
    expect(v.unchanged).toBe("agree");
    expect(v["missing capability"]).toBe("agree");
    expect(v["missing item"]).toBe("agree");
    const text = await run(root, "adopt", "parity");
    expect(text.code).toBe(0);
    expect(text.all.toLowerCase()).not.toContain("parity not established");
    // The link is made in the throwaway worktree only.
    expect(lstatSync(join(root, "node_modules")).isDirectory()).toBe(true);
    expect(Bun.spawnSync(["git", "status", "--porcelain"], { cwd: root }).stdout.toString()).toBe("");
  }, 120_000);

  test("3a. [adopt] setup creating the dependency: parity established", async () => {
    const setup = `mkdir -p node_modules && ln -s ${REPO.replace(/\/$/, "")} node_modules/needlestack`;
    const root = await repo(`setup = ${JSON.stringify(setup)}`);
    const r = await run(root, "adopt", "parity", "--json");
    expect(r.code, r.all).toBe(0);
    const v = verdicts(r.json());
    expect(v.unchanged).toBe("agree");
    expect(v["missing capability"]).toBe("agree");
  }, 120_000);

  test("3b. a failing setup is named and nothing is judged", async () => {
    const root = await repo(`setup = "echo setup-went-wrong-marker >&2; exit 3"`);
    const r = await run(root, "adopt", "parity");
    expect(r.code, r.all).not.toBe(0);
    expect(r.all).toContain("setup-went-wrong-marker");
    expect(r.all.toLowerCase()).toContain("setup");
    expect(r.all.toLowerCase()).not.toContain("no disagreement");
    const j = await run(root, "adopt", "parity", "--json");
    expect(j.code).not.toBe(0);
    for (const [name, verdict] of Object.entries(verdicts(j.json()))) expect(verdict, name).not.toBe("agree");
  }, 120_000);
});
