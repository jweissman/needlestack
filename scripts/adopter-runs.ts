#!/usr/bin/env bun
// NS-722: what an adopter's own CI says of hs. One line for each recent run of its shadow job (hs adopt provider writes that workflow), then every
// line that says something does not hold. The job is informational, so its own conclusion hides a failed step: the log is read, not the tick.
// bun scripts/adopter-runs.ts OWNER/REPO [RUNS] [WORKFLOW]   reads GitHub through gh; writes nothing.

export interface AdopterRun {
  hs?: string;
  /** Revisions the readiness report has observed. */
  observed?: number;
  ready?: boolean;
  /** Whether hs and the native gate agreed over the parity cases; absent when parity did not run (a pull request). */
  agreed?: boolean;
  /** The provider's integrity as readiness puts it, when it is anything but ready. */
  integrity?: string;
  faults: string[];
}

/** One run's log, as `gh run view --log` prints it. Pure. */
export function readRun(log: string): AdopterRun {
  const lines = log.split("\n").map((l) => l.replace(/^[^\t]*\t[^\t]*\t/, "").replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ""));
  const find = (re: RegExp) => lines.map((l) => re.exec(l)).find(Boolean) ?? undefined;
  const observed = find(/^\s+revisions observed\s+(\d+)/)?.[1];
  const verdict = find(/^(✓ no known blocker|✗ not ready)/)?.[1];
  const parity = find(/^(✓ no disagreement|✗ \d+ disagreement)/)?.[1];
  const integrity = find(/^\s+provider and census integrity\s+(trial-ready|blocked)\s+(.*)$/);
  const hs = find(/^hs (\d+\.\d+\.\d+)/)?.[1];
  return {
    ...(hs ? { hs } : {}),
    ...(observed ? { observed: Number(observed) } : {}),
    ...(verdict ? { ready: verdict.startsWith("✓") } : {}),
    ...(parity ? { agreed: parity.startsWith("✓") } : {}),
    ...(integrity ? { integrity: `${integrity[1]}: ${integrity[2]!.trim()}` } : {}),
    faults: [...new Set(lines.filter((l) => /^\s*✗ |^##\[error\]/.test(l)).map((l) => l.trim()))],
  };
}

export function runLine(at: string, r: AdopterRun): string {
  const parity = r.agreed === undefined ? "parity not run" : r.agreed ? "agrees" : "DISAGREES";
  const ready = r.ready === undefined ? "readiness not said" : r.ready ? "no blocker" : "not ready";
  return [at.slice(0, 16), `hs ${r.hs ?? "?"}`, `${r.observed ?? "?"} observed`, parity, ready, ...(r.integrity ? [r.integrity] : []), ...(r.faults.length ? [`${r.faults.length} faults`] : [])].join(" · ");
}

async function gh(...args: string[]): Promise<string> {
  const p = Bun.spawn(["gh", ...args], { stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  if ((await p.exited) !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")}: ${err.trim()}`);
  return out;
}

if (import.meta.main) {
  const [repo, count = "10", workflow = "haystack-shadow.yml"] = process.argv.slice(2);
  if (!repo) {
    console.error("bun scripts/adopter-runs.ts OWNER/REPO [RUNS] [WORKFLOW]");
    process.exit(2);
  }
  const runs = JSON.parse(await gh("run", "list", "--repo", repo, "--workflow", workflow, "--status", "completed", "--limit", count, "--json", "databaseId,createdAt")) as { databaseId: number; createdAt: string }[];
  const read = await Promise.all(runs.map(async (r) => readRun(await gh("run", "view", String(r.databaseId), "--repo", repo, "--log"))));
  runs.forEach((r, i) => {
    console.log(runLine(r.createdAt, read[i]!));
    for (const f of read[i]!.faults.slice(0, 5)) console.log(`    ${f}`);
  });
  if (!runs.length) console.log(`no finished run of ${workflow} in ${repo}`);
}
