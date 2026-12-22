// NS-705: a landing is tried by the tree that is about to ship. A landing is run by the hs on trunk, so a fault in how hs lands is first met by
// the landing after the one that brought it, which was once after a release (NS-703, in v0.3.16). This clones the commit into a scratch directory
// and lands a small lane there with the clone's own hs. Tried on v0.3.16, it fails as the next landing here did.
//   bun scripts/land-trial.ts [COMMIT]     default HEAD. Exit 0 it landed, 1 it did not, 3 it could not be tried (no cargo)
// The clone's land gate is this repository's without repo:test and ratchets: the release gate has run the suite, and ratchets reads its count.

import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LEFT_OUT = ["repo:test", "ratchets"];

/** The configuration with the land gate's slow requirements taken out; throws when it no longer looks as expected. */
export function trialConfig(config: string): string {
  let cut = 0;
  const out = config.replace(/(\[gate\.land\][^[]*?requires = )\[([^\]]*)\]/, (_, head: string, list: string) => {
    const kept = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]!).filter((r) => !LEFT_OUT.includes(r));
    cut = [...list.matchAll(/"([^"]+)"/g)].length - kept.length;
    return `${head}[${kept.map((r) => JSON.stringify(r)).join(", ")}]`;
  });
  if (cut !== LEFT_OUT.length) throw new Error(`[gate.land] no longer requires ${LEFT_OUT.join(" and ")}: scripts/land-trial.ts does not know this gate`);
  return out;
}

async function trial(from: string, commit: string): Promise<number> {
  if (!Bun.which("cargo")) return console.log("land-trial: unknown, cargo is not installed, so the gate's parity check cannot run"), 3;
  const base = mkdtempSync(join(tmpdir(), "hs-land-trial-"));
  const root = join(base, "repo");
  const env = { ...process.env, HAYSTACK_TELEMETRY: "off", HAYSTACK_OFFLINE: "1", GIT_AUTHOR_NAME: "trial", GIT_AUTHOR_EMAIL: "trial@example.invalid", GIT_COMMITTER_NAME: "trial", GIT_COMMITTER_EMAIL: "trial@example.invalid" };
  const git = (...a: string[]) => {
    const r = Bun.spawnSync(["git", ...a], { cwd: root, env });
    if (r.exitCode !== 0) throw new Error(`git ${a.slice(0, 3).join(" ")}: ${r.stderr.toString().trim()}`);
  };
  try {
    const cloned = Bun.spawnSync(["git", "clone", "-q", "--no-local", from, root], { env });
    if (cloned.exitCode !== 0) throw new Error(cloned.stderr.toString().trim());
    git("checkout", "-q", "-B", "main", commit);
    git("remote", "remove", "origin"); // a trial can push nowhere
    symlinkSync(join(from, "node_modules"), join(root, "node_modules"));
    writeFileSync(join(root, ".haystack"), trialConfig(readFileSync(join(root, ".haystack"), "utf8")));
    git("commit", "-qam", "the trial's gate");
    git("checkout", "-q", "-b", "lane/trial");
    writeFileSync(join(root, "docs", "trial.md"), "# A trial lane\n");
    git("add", "docs");
    git("commit", "-qm", "A trial lane");
    git("checkout", "-q", "main");
    const p = Bun.spawnSync([process.execPath, "bin/hs", "land", "lane/trial"], { cwd: root, env, stdout: "inherit", stderr: "inherit" });
    console.log(p.exitCode === 0 ? `land-trial: a lane landed with the hs at ${commit}` : `(fail) land-trial: a lane did not land with the hs at ${commit}`);
    return p.exitCode === 0 ? 0 : 1;
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const from = join(import.meta.dir, "..");
  const at = Bun.spawnSync(["git", "rev-parse", "--verify", `${process.argv[2] ?? "HEAD"}^{commit}`], { cwd: from }).stdout.toString().trim();
  if (!at) throw new Error("land-trial: no such commit");
  process.exitCode = await trial(from, at);
}
