// NS-606 acceptance (second agent): on a provider repository of Kyrie's shape grown to 3,000 rows and 7,000 input files,
// with an accepted verify and nothing changed since, the front door answers register --json natively: no hand-over to
// the TypeScript hs, and the same bytes and exit code. Reproduced 2026-12-16 at d7dcce5: it handed over on every run,
// because one input's mtime printed .9062 in Bun's stat memo and .9063 in Rust. A changed input still hands over.
// Builds hsr with cargo --offline (no network); without cargo there is nothing to observe and the cases are skipped.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HS, kyrie, sh } from "./kyrie-fixture.ts";

const HOME = join(import.meta.dir, "..");
const HSR = join(HOME, "target/release/hsr");
const cargo = Bun.which("cargo") !== null;
const MARK = "NS606_HANDED_OVER";

let root = "";
let stub = "";

/** Runs the front door with a fallback that marks stderr, so a hand-over is visible. */
function front(...args: string[]) {
  const p = Bun.spawnSync([HSR, ...args], {
    cwd: root,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, HAYSTACK_TELEMETRY: "off", HS_FALLBACK: stub, NS606_BUN: process.execPath, NS606_HS: HS },
  });
  return { code: p.exitCode, out: p.stdout.toString(), handedOver: p.stderr.toString().includes(MARK) };
}

function ts(...args: string[]) {
  const p = Bun.spawnSync([process.execPath, HS, ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  return { code: p.exitCode, out: p.stdout.toString() };
}

describe.skipIf(!cargo)("the front door answers a large accepted provider repository natively (NS-606)", () => {
  beforeAll(() => {
    const b = Bun.spawnSync(["cargo", "build", "--release", "-q", "--offline"], { cwd: HOME, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    if (b.exitCode !== 0) throw new Error(`cargo build failed: ${b.stderr.toString()}`);
    stub = join(mkdtempSync(join(tmpdir(), "ns606-stub-")), "fallback.sh");
    writeFileSync(stub, `#!/bin/sh\necho ${MARK} >&2\nexec "$NS606_BUN" "$NS606_HS" "$@"\n`);
    chmodSync(stub, 0o755);
    root = kyrie();
    for (let i = 0; i < 7000; i++) {
      const d = join(root, "doc", "fixtures", `bucket${Math.floor(i / 20)}`);
      if (i % 20 === 0) mkdirSync(d, { recursive: true });
      writeFileSync(join(d, `input${i}.txt`), `fixture ${i}\n`);
    }
    appendFileSync(join(root, "doc/register.md"), Array.from({ length: 2997 }, (_, i) => `| OR-${i + 4} | item number ${i} | open |\n`).join(""));
    sh(root, "add", "-A");
    sh(root, "commit", "--quiet", "-m", "grown");
    const v = ts("verify");
    if (v.code !== 0) throw new Error(`verify failed: ${v.out}`);
  }, 300_000);

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  test.failing("register --json is answered natively on every one of five runs", () => {
    for (let i = 0; i < 5; i++) expect(front("register", "--json").handedOver).toBe(false);
  }, 60_000);

  test("the answer is the TypeScript hs's, byte for byte, with its exit code", () => {
    const n = front("register", "--json");
    const t = ts("register", "--json");
    expect(n.code).toBe(t.code);
    expect(n.out).toBe(t.out);
  }, 60_000);

  test("an input changed after verify still hands over", () => {
    appendFileSync(join(root, "doc/fixtures/bucket0/input0.txt"), "changed\n");
    expect(front("register", "--json").handedOver).toBe(true);
  }, 60_000);
});
