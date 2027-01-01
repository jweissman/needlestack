// Is "proved" true of what ships? (NS-1166) What a release asks: in a scratch clone of this repository the quick specs are run and recorded, then scripts/proofs-check.ts
// breaks the code at random and runs every spec hs still calls proved. None may fail, and something that was broken must, or it showed nothing and the next seed is tried.
//   bun scripts/proofs-audit.ts [--seed N]
import { existsSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What one seed came to: a wrong answer, nothing shown, or that it held. */
export function seedSaid(out: string): "wrong" | "nothing" | "holds" {
  const m = /^(\d+) specs called proved: (\d+) tests passed, (\d+) failed\. Those called due: (\d+) failed\./m.exec(out);
  if (!m) return "nothing";
  return Number(m[3]) ? "wrong" : Number(m[4]) && Number(m[2]) ? "holds" : "nothing";
}

/** The specs to record: the quickest first, for as long as `seconds` in all, each under two. A slow one starts programs, and hs calls few of those proved. */
export function quickest(ms: Record<string, number>, seconds: number): string[] {
  let sum = 0;
  return Object.entries(ms).filter(([, t]) => t < 2_000).sort((a, b) => a[1] - b[1]).filter(([, t]) => (sum += t) <= seconds * 1000).map(([f]) => f);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const seed = args.includes("--seed") ? Number(args[args.indexOf("--seed") + 1]) : (Date.now() % 1_000_000) + 1;
  const from = join(import.meta.dir, "..");
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hs-proofs-audit-")));
  const clone = join(home, "clone");
  // Asked as on a desk, wherever it runs, as scripts/soak.ts is.
  const env = { ...process.env, CI: undefined, GITHUB_ACTIONS: undefined, CLAUDECODE: undefined };
  const run = (argv: string[], cwd = clone) => {
    const r = Bun.spawnSync(argv, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  let said: ReturnType<typeof seedSaid> = "nothing";
  try {
    if (run(["git", "clone", "-q", "--local", from, clone], from).code) throw new Error("could not clone");
    symlinkSync(realpathSync(join(from, "node_modules")), join(clone, "node_modules"));
    const specs = quickest((await Bun.file(join(from, "test/timings.json")).json()).files, 60).filter((f) => existsSync(join(clone, f)) && f.startsWith("apps/haystack/src/"));
    const recorded = run([join(clone, "bin/hs"), "proofs", "run", ...specs]);
    console.log(`${specs.length} quick specs run: ${/\d+ passed, \d+ failed/.exec(recorded.out)?.[0] ?? recorded.err.trim()}`);
    if (recorded.code) console.log(`${recorded.out}${recorded.err}`.split("\n").filter((l) => /✗|fail|error/.test(l)).slice(0, 12).join("\n"));
    for (let k = 0; k < 3 && said === "nothing"; k++) {
      const r = run([process.execPath, join(from, "scripts/proofs-check.ts"), clone, "--seed", String(seed + k), "--in", "apps/haystack/src"]);
      said = seedSaid(r.out);
      console.log(`${{ wrong: "✗ proved and not true", nothing: "· showed nothing", holds: "✓ proved is true" }[said]} · ${r.out.split("\n").find((l) => / specs called proved/.test(l)) ?? r.err.trim().split("\n").at(-1)}`);
      if (said !== "holds") console.log(r.out);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  process.exit(said === "holds" ? 0 : 1);
}
