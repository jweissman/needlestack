// NS-372: a support run's receipt is usable by a person: hs support NAME --last.

import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastReceipt } from "./commands/plumbing/support.ts";
import { SUPPORT_TAIL, type LedgerEntry } from "./ledger.ts";

const BIN = join(import.meta.dir, "../../../bin/haystack");
const hs = (root: string, ...args: string[]) => {
  const p = Bun.spawnSync(["bun", BIN, "--root", root, ...args], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "" } });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
};
const git = (root: string, ...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root, stderr: "pipe" });

async function repo(config: string) {
  const root = await mkdtemp(join(tmpdir(), "hs-support-last-"));
  git(root, "init", "-q");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  await Bun.write(join(root, ".haystack"), config);
  await Bun.write(join(root, "in.txt"), "one");
  await Bun.write(join(root, "mode"), "pass");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "seed");
  return root;
}

const CONFIG = `[support.keyed]
command = "for i in $(seq 1 30); do echo line-$i; done; test \\"$(cat mode)\\" = pass"
cache_inputs = ["in.txt"]

[support.slow]
command = "sleep 5"
timeout = 1

[gate.k]
requires = ["repo:keyed"]
`;

test("nothing has run: it says so and gives the command", async () => {
  const root = await repo(CONFIG);
  try {
    const r = hs(root, "support", "keyed", "--last");
    expect(r.code).toBe(0);
    expect(r.out).toContain("has not run here yet");
    expect(r.out).toContain("next: hs keyed");
    expect(hs(root, "support", "nope", "--last").code).toBe(2);
    // "support run NAME" is what people and agents guess: it is the same run.
    expect(hs(root, "support", "run", "keyed").code).toBe(0);
    expect(hs(root, "support", "keyed", "--last").out).toContain("repo:keyed: passed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed run shows definition, revision, inputs, duration, exit, a bounded tail and the next command", async () => {
  const root = await repo(CONFIG);
  try {
    await Bun.write(join(root, "mode"), "fail");
    expect(hs(root, "keyed").code).not.toBe(0);
    const r = hs(root, "support", "keyed", "--last");
    expect(r.out).toContain("repo:keyed: failed (exit 1)");
    expect(r.out).toMatch(/definition sha256:[0-9a-f]+/);
    expect(r.out).toContain("inputs: 1:");
    expect(r.out).toContain("with uncommitted changes");
    expect(r.out).toContain("ran: yes, 0 retries");
    expect(r.out).toContain(`last ${SUPPORT_TAIL} lines of output:`);
    expect(r.out).toContain("line-30");
    expect(r.out).not.toContain("line-5\n");
    expect(r.out).toContain("next: hs keyed");
    const j = JSON.parse(hs(root, "support", "keyed", "--last", "--json").out);
    expect(j.receipt.support.tail.length).toBeLessThanOrEqual(SUPPORT_TAIL);
    expect(j.receipt.support.ending).toBe("failed");
    expect(j.next).toBe("hs keyed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a gate's reused pass shows as cached, and says how to run it fresh", async () => {
  const root = await repo(CONFIG);
  try {
    expect(hs(root, "gate", "k").code).toBe(0);
    let r = hs(root, "support", "keyed", "--last");
    expect(r.out).toContain("repo:keyed: passed");
    expect(r.out).toContain("ran: yes");
    expect(r.out).not.toContain("lines of output");
    expect(hs(root, "gate", "k").code).toBe(0);
    r = hs(root, "support", "keyed", "--last");
    expect(r.out).toContain("ran: no, cached");
    expect(r.out).toContain("next: hs run repo:keyed --fresh");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a timeout is said as a timeout, not a failure", async () => {
  const root = await repo(CONFIG);
  try {
    hs(root, "slow");
    const r = hs(root, "support", "slow", "--last");
    expect(r.out).toContain("repo:slow: timed out");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("lastReceipt: words for an entry with no support record", () => {
  const e = { run: "r", capability: "repo:x", status: "passed", revision: "abc", runner: "l", finished_at: "t", digest: {} } as LedgerEntry;
  expect(lastReceipt("x", e).lines[0]).toContain("has not run");
});
