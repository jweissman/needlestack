// NS-463: parity compares kernels, so it must not run a support task a ratchet reads (a landing runs the suite once).
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NATIVE, notCompared, parity, REQUESTS } from "../scripts/parity.ts";

const built = join(import.meta.dir, "../target/release/hsr");

/** The newest modification time under a directory (0 when it is absent). */
function newest(dir: string): number {
  if (!existsSync(dir)) return 0;
  return Math.max(0, ...readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs)));
}

// NS-496: a built hsr older than its sources predates what these tests assert (a stale binary failed them on any machine, not for want of a
// home or git identity), so it is compared only when it is at least as new as crates/.
const hsr = existsSync(built) && statSync(built).mtimeMs >= newest(join(import.meta.dir, "../crates")) ? built : "/nonexistent-hsr";

/** A repository whose ratchet reads a support task; the task appends a line to `counter` (outside the repository) each time it runs. */
function fixture(counter: string): string {
  const root = mkdtempSync(join(tmpdir(), "parity-once-"));
  mkdirSync(join(root, "ratchets"));
  writeFileSync(join(root, ".haystack"), `[support.count]
description = "counts its own runs"
command = "echo run >> ${counter}; echo '5 pass'"

[ratchet.passes]
description = "reads the task"
from = "repo:count"
pattern = '^\\s*(\\d+) pass'
baseline = "ratchets/passes.json"
compare = "nondecreasing"
`);
  writeFileSync(join(root, "ratchets/passes.json"), '{"value":5}\n');
  const sh = (argv: string[]) => Bun.spawnSync(argv, { cwd: root, stdout: "ignore", stderr: "ignore" });
  sh(["git", "init", "-q"]);
  sh(["git", "add", "-A"]);
  sh(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "t"]);
  return root;
}

const runs = (counter: string) => (existsSync(counter) ? readFileSync(counter, "utf8").split("\n").filter(Boolean).length : 0);

test("a parity run does not run the support task a ratchet reads, and names the ratchet it left out", async () => {
  const dir = mkdtempSync(join(tmpdir(), "parity-once-count-"));
  const counter = join(dir, "runs");
  const root = fixture(counter);
  try {
    const kernels = existsSync(hsr) ? ["hs kernel", `${hsr} kernel`] : ["hs kernel", "hs kernel"];
    const results = await parity(kernels[0]!, kernels[1]!, root, REQUESTS);
    expect(results.flatMap((r) => r.diffs)).toEqual([]);
    // NS-501: every request parity sends, to both kernels, not only verify: no support task ran.
    expect(results.length).toBe(REQUESTS.length);
    expect(runs(counter)).toBe(0);
    // The porcelain half of the gate (hs's own native commands) runs no support task either.
    for (const command of NATIVE) Bun.spawnSync([process.execPath, join(import.meta.dir, "../apps/haystack/src/cli.ts"), "--root", root, ...command], { cwd: root, stdout: "ignore", stderr: "ignore" });
    expect(runs(counter)).toBe(0);
    expect(notCompared(root)).toEqual(["ratchet:passes (reads repo:count, a support task: not run, not compared)"]);

    // Control: a verify that does not opt out does run it, once per kernel, so the zero above is the opt-out and not a dead fixture.
    await parity(kernels[0]!, "hs kernel", root, [{ op: "verify" }]);
    expect(runs(counter)).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}, 120000);

test("verify refuses a tasks that is not a boolean", async () => {
  const dir = mkdtempSync(join(tmpdir(), "parity-once-bad-"));
  const root = fixture(join(dir, "runs"));
  try {
    const [r] = await parity("hs kernel", "hs kernel", root, [{ op: "verify", args: { tasks: "no" } }]);
    expect(r!.diffs).toEqual([]);
    if (existsSync(hsr)) expect((await parity("hs kernel", `${hsr} kernel`, root, [{ op: "verify", args: { tasks: "no" } }]))[0]!.diffs).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);
