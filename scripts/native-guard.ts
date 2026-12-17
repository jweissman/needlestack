// The native guard (NS-632): which path answered each native-eligible read. Parity compares bytes, not which kernel
// answered, so a change that hands a repository's reads to the TypeScript hs passes every other gate.
//   bun scripts/native-guard.ts [HSR]   observe, compare with ratchets/native_reads.json, exit 1 on a regression
//   bun scripts/native-guard.ts --print print the observation as the baseline's JSON (to write a new baseline)
// Observation: run hsr with HS_FALLBACK set to a stub that exits HANDED (97): the front door either answers (any other
// exit) or hands the command over (97). Output is never read. Baseline: ratchets/native_reads.json maps repository ->
// read -> "native" | "handed-over"; only a read recorded "native" that is now handed over fails (the other way is progress).
// Repositories: needlestack itself, and the NS-580 provider-backed fixture (test/kyrie-fixture.ts).
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const HANDED = 97;
export type Path = "native" | "handed-over";
export type Observed = Record<string, Record<string, Path>>;
export const BASELINE = join(import.meta.dir, "../ratchets/native_reads.json");
export const READS: Record<string, string[]> = {
  needlestack: ["register --json", "sprint", "atlas --json"],
  kyrie: ["register --json", "atlas --json"],
};

/** Each read of `root`, as hsr's front door answers it: "native", or "handed-over" when it reached the fallback. */
export function observe(hsr: string, root: string, reads: string[]): Record<string, Path> {
  const dir = mkdtempSync(join(tmpdir(), "native-guard-"));
  try {
    const stub = join(dir, "fallback");
    writeFileSync(stub, `#!/bin/sh\nexit ${HANDED}\n`);
    chmodSync(stub, 0o755);
    const out: Record<string, Path> = {};
    for (const read of reads) {
      const r = Bun.spawnSync([hsr, "--root", root, ...read.split(" ")], { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "ignore", env: { ...process.env, HS_FALLBACK: stub, HAYSTACK_TELEMETRY: "off" } });
      out[read] = r.exitCode === HANDED ? "handed-over" : "native";
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The "repo: read" lines the baseline records native and `now` hands over (a read missing from `now` counts as handed over). */
export function regressions(now: Observed, baseline: Observed): string[] {
  const out: string[] = [];
  for (const [repo, reads] of Object.entries(baseline)) for (const [read, path] of Object.entries(reads)) {
    if (path === "native" && now[repo]?.[read] !== "native") out.push(`${repo}: hs ${read} is handed to the TypeScript hs (the baseline records it native)`);
  }
  return out;
}

export async function main(argv: string[]): Promise<number> {
  const root = join(import.meta.dir, "..");
  const hsr = argv.find((a) => !a.startsWith("--")) ?? join(root, "target/release/hsr");
  const { kyrie, hs } = await import("../test/kyrie-fixture.ts");
  const kyrieRoot = kyrie();
  hs(kyrieRoot, "verify"); // accepts the providers' results at the final commit: a native answer is made from a fresh one
  try {
    const now: Observed = { needlestack: observe(hsr, root, READS.needlestack!), kyrie: observe(hsr, kyrieRoot, READS.kyrie!) };
    if (argv.includes("--print")) return console.log(JSON.stringify(now, null, 2)), 0;
    const bad = regressions(now, JSON.parse(await Bun.file(BASELINE).text()) as Observed);
    for (const line of bad) console.log(`native-guard: ${line}`);
    console.log(bad.length ? `native-guard: FAILED, ${bad.length} native read(s) handed over (ratchets/native_reads.json)` : "native-guard: every read the baseline records native is answered natively");
    return bad.length ? 1 : 0;
  } finally {
    rmSync(kyrieRoot, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
