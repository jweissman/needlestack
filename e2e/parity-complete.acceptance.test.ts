// NS-534 / NS-535 / NS-536 acceptance (second-hand, from Kyrie's adoption report, issue #10): hs adopt parity
// separates agreement from completeness; a provider names where an identity is DECLARED apart from its proofs;
// the generated opt-in promotion test fails when a required case did not run. Tier-0: temp git repos, a fake
// oracle (the ledger appliance's own verify), no network. Driven through the real CLI.
//
// FIELD NAMES the implementer must follow:
//   NS-534  ParityRun JSON gains
//             completeness: { required: number, run: number, not_run: string[] }
//               required = every case hs adopt parity names (CASES, 12); run = those whose verdict is not "not run"
//               (and not "not judged"/"baseline fails"); not_run = the names of the rest, in case order.
//             agreement: boolean   true when no executed case disagrees (disagreements === 0)
//             established: true only when the baseline holds AND completeness.not_run is empty.
//           Text output: a line naming "N of M required cases ran" and the not-run case names comes BEFORE the case
//           table when incomplete.
//   NS-535  a manifest pin (and item, capability) may carry  declared: { file: string, line: number }  (1-based,
//           like an item's file/line). The "missing pin" mutation deletes that line when the pin has `declared`,
//           else falls back to its first proof's test line (today's behaviour).
//   NS-536  the generated test/haystack-adoption.test.ts: its HS_ADOPTION_PARITY test asserts the run's
//           completeness (reads `completeness.not_run` / `established` from `hs adopt parity --json`) as well as
//           the absence of disagreements. The focused provider-contract test stays cheap (never runs parity).
//
// Open (not settled here): the exit code of `hs adopt parity` on an incomplete run is left unasserted.

import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = new URL("..", import.meta.url).pathname;
const HS = join(REPO, "bin/hs");
const PROVIDE = "bun scripts/haystack.ts provide";
const ORACLE = "bun scripts/haystack.ts verify --json";
const MUTATION = `bun -e 'const f = "doc/feature-map.json"; const m = await Bun.file(f).json(); m.capabilities = m.capabilities.filter((c) => c.id !== "accounts"); await Bun.write(f, JSON.stringify(m))'`;

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const env = (): Record<string, string | undefined> => {
  const e: Record<string, string | undefined> = { ...process.env, HAYSTACK_RUNNER: "local:test", TZ: "UTC" };
  for (const k of ["HAYSTACK_SESSION", "HAYSTACK_TELEMETRY", "NEEDLE_JOB", "HS_ADOPTION_PARITY"]) delete e[k];
  return e;
};

async function sh(argv: string[], cwd: string, extra: Record<string, string> = {}) {
  const p = Bun.spawn(argv, { cwd, env: { ...env(), ...extra }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr, all: stdout + stderr, json: () => JSON.parse(stdout) };
}
const run = (cwd: string, ...args: string[]) => sh([process.execPath, HS, ...args], cwd);

/** The ledger appliance adopted as a provider, with its native gate as the oracle. */
async function repo(o: { capabilityMutation: boolean; declared?: boolean }) {
  const root = mkdtempSync(join(tmpdir(), "ns534-"));
  dirs.push(root);
  cpSync(join(REPO, "examples/ledger"), root, { recursive: true });
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  mkdirSync(join(root, "node_modules"), { recursive: true });
  symlinkSync(REPO, join(root, "node_modules/needlestack"));
  if (o.declared) {
    // Pins are DECLARED by a feature scenario (file:line) and VOUCHED for by a line in a separate test file.
    const script = join(root, "scripts/haystack.ts");
    const src = readFileSync(script, "utf8");
    const from = "proofs: [{ file: x.file, test: `[${x.id}]` }]";
    expect(src).toContain(from);
    writeFileSync(script, src.replace(from, 'proofs: [{ file: "test/proofs.test.ts", test: `[${x.id}]` }], declared: { file: x.file, line: x.line }'));
    const ids = [...readFileSync(join(root, "features/posting.feature"), "utf8").matchAll(/\[([\w-]+\/[\w-]+)\]/g), ...readFileSync(join(root, "features/reports.feature"), "utf8").matchAll(/\[([\w-]+\/[\w-]+)\]/g)].map((m) => m[1]);
    mkdirSync(join(root, "test"), { recursive: true });
    writeFileSync(join(root, "test/proofs.test.ts"), `${ids.map((id) => `// proves [${id}]`).join("\n")}\n`);
  }
  const git = (...a: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.email=t@example.invalid", "-c", "user.name=t", ...a], { cwd: root });
    if (r.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  };
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  const a = await run(root, "adopt", "provider", "--command", PROVIDE, "--oracle", ORACLE, "--inputs", "doc/** features/** scripts/** src/** test/**", "--apply");
  expect(a.code, a.all).toBe(0);
  const cfg = readFileSync(join(root, ".haystack"), "utf8").split("\n").filter((l) => !/^\s*#?\s*(link|setup)\s*=/.test(l)).join("\n");
  const mut = o.capabilityMutation ? `\n[adopt.mutations]\nmissing_capability = ${JSON.stringify(MUTATION)}\n` : "";
  writeFileSync(join(root, ".haystack"), `${cfg.replace(/^\[adopt\]\n/m, `[adopt]\nlink = ["node_modules"]\n`)}${mut}`);
  const v = await run(root, "verify");
  expect(v.code, v.all).toBe(0);
  expect((await run(root, "ratchets", "--update")).code).toBe(0);
  git("add", "-A");
  git("commit", "-qm", "adopt");
  return root;
}

const memo = <T>(f: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= f());
};
const incomplete = memo(() => repo({ capabilityMutation: false }));
const complete = memo(() => repo({ capabilityMutation: true }));
const declaredRepo = memo(() => repo({ capabilityMutation: true, declared: true }));
const incompleteRun = memo(async () => (await run(await incomplete(), "adopt", "parity", "--json")).json());

describe("NS-534: parity separates agreement from completeness", () => {
  test("NS-534 a run with an unrun required case carries completeness counts and names the case", async () => {
    const j = await incompleteRun();
    // Fixture sanity: the capability mutation really did not run, and nothing disagrees.
    expect(j.cases.find((c: any) => c.case === "missing capability").verdict).toBe("not run");
    expect(j.disagreements).toBe(0);
    expect(j.completeness).toEqual({ required: 12, run: 11, not_run: ["missing capability"] });
  }, 240_000);

  test("NS-534 established is false while a required case did not run, and agreement is reported separately as true", async () => {
    const j = await incompleteRun();
    expect(j.established).toBe(false);
    expect(j.agreement).toBe(true);
  }, 240_000);

  test("NS-534 the text output leads with completeness, before the case table", async () => {
    const r = await run(await incomplete(), "adopt", "parity");
    const at = r.stdout.search(/11 of 12 required cases ran/);
    expect(at, r.stdout).toBeGreaterThanOrEqual(0);
    expect(r.stdout.slice(at)).toContain("missing capability");
    expect(at).toBeLessThan(r.stdout.search(/^\s*\S\s+unchanged\s/m));
  }, 240_000);

  test("NS-534 when every required case ran: completeness is whole, established and in agreement", async () => {
    const r = await run(await complete(), "adopt", "parity", "--json");
    expect(r.code, r.all).toBe(0);
    const j = r.json();
    expect(j.completeness).toEqual({ required: 12, run: 12, not_run: [] });
    expect(j.established).toBe(true);
    expect(j.agreement).toBe(true);
  }, 240_000);
});

describe("NS-535: a provider names where an identity is declared apart from its proofs", () => {
  test("NS-535 the missing-pin mutation removes the declaration, so the provider stops emitting the pin", async () => {
    const root = await declaredRepo();
    const j = (await run(root, "adopt", "parity", "--json")).json();
    const c = j.cases.find((x: any) => x.case === "missing pin");
    expect(c.verdict, JSON.stringify(c)).toBe("agree");
    expect(c.removed.length).toBeGreaterThan(0);
    expect(c.why).toContain("features/");
    expect(c.why).not.toContain("test/proofs.test.ts");
    expect(j.completeness?.not_run ?? []).not.toContain("missing pin");
  }, 240_000);

  test("NS-535 with no declaration the mutation falls back to the proof's test line (today's behaviour, guarded)", async () => {
    // The ledger's stock provider names its scenario as the proof and gives no `declared`.
    const j = (await run(await complete(), "adopt", "parity", "--json")).json();
    const c = j.cases.find((x: any) => x.case === "missing pin");
    expect(c.verdict, JSON.stringify(c)).toBe("agree");
    expect(c.removed.length).toBeGreaterThan(0);
  }, 240_000);
});

describe("NS-536: the promotion parity test fails when a required case did not run", () => {
  const TESTFILE = "test/haystack-adoption.test.ts";
  /** An `hs` on PATH, as the generated test expects. */
  const shim = memo(async () => {
    const d = mkdtempSync(join(tmpdir(), "ns536-bin-"));
    dirs.push(d);
    writeFileSync(join(d, "hs"), `#!/bin/sh\nexec ${process.execPath} ${HS} "$@"\n`);
    chmodSync(join(d, "hs"), 0o755);
    return d;
  });
  const bunTest = async (root: string, parity: boolean) => sh([process.execPath, "test", TESTFILE], root, { PATH: `${await shim()}:${process.env.PATH}`, ...(parity ? { HS_ADOPTION_PARITY: "1" } : {}) });

  test("NS-536 the generated test checks completeness, and the focused test stays cheap", async () => {
    const text = readFileSync(join(await incomplete(), TESTFILE), "utf8");
    const at = text.indexOf("HS_ADOPTION_PARITY");
    expect(at).toBeGreaterThan(0);
    expect(text.slice(0, at)).not.toMatch(/"parity"/);
    expect(text.slice(at)).toMatch(/completeness|not_run/);
    expect(text.slice(at)).toMatch(/established/);
  }, 240_000);

  test("NS-536 opt-in, the generated parity test FAILS when a required case did not run", async () => {
    const r = await bunTest(await incomplete(), true);
    expect(r.code, r.all).not.toBe(0);
    expect(r.all).toContain("missing capability");
  }, 300_000);

  test("NS-536 opt-in, the generated parity test passes when every required case ran (guard)", async () => {
    const r = await bunTest(await complete(), true);
    expect(r.code, r.all).toBe(0);
  }, 300_000);

  test("NS-536 without the opt-in, an incomplete run does not fail the focused tests (guard)", async () => {
    const r = await bunTest(await incomplete(), false);
    expect(r.code, r.all).toBe(0);
  }, 300_000);
});
