// The speed of the everyday reads (NS-597): one number per command, in milliseconds, for a measure the release gate bounds.
//   bun scripts/timing.ts               JSON {"orchard": {"stats": 2, ...}, "kyrie": {...}}, the baseline in ratchets/read_times.json (about 3 s)
//   bun scripts/timing.ts --table       the same as a table
//   bun scripts/timing.ts --worst       ONE number, for [measure.read_times]: the worst read as a multiple of its baseline
//                                       (ratchets/read_times.json); re-measures what looks slow first (below)
//   bun scripts/timing.ts --startup     also, apart: what a Bun process costs before any work (bun alone, hs --version)
//   bun scripts/timing.ts --iterations 25
// Method (docs/haystack/measures.md, "Read times"):
//   - each command runs IN THIS PROCESS (the registry's own run(call), output swallowed), so Bun's start-up and hs's module
//     load are not in the number, and a loaded machine moves it less than a wall-clock subprocess would;
//   - one warm-up run, then `iterations` timed runs, and the number is the lower quartile: a pause from another lane
//     lengthens a few runs, never shortens one, so the low end is the work itself;
//   - a reading is never below RESOLUTION_MS: a cache hit takes 0.1 to 1 ms, which nothing should judge;
//   - load swings the machine 2 to 4 times between runs here, and no quantile survives a whole run in a bad window; so
//     with --worst, any reading above SUSPECT times its baseline is measured again (up to ROUNDS in all) and each key
//     keeps its lowest. A real regression is slow every round; noise is not. The release gate bounds the number at 2;
//     it is not a ratchet in the land gate: land runs while other lanes' suites load the machine 3 to 5x for minutes, and a
//     number that load can move past its bound would fail a good landing (tried: it did, 8 reads at 3 to 4x, NS-597);
//   - "stats~miss" and "next~miss" run with the cache bypassed (HAYSTACK_FRESH=1): the first read after a commit or a
//     register edit (NS-596), the number the S-12 work is meant to move. They take fewer iterations: each costs 0.1 to 0.4 s.
//   - "stats-json~edit" runs after a line is added to the register each time: the first read after a tracked edit (NS-645);
//   - three repositories: orchard (examples/orchard, a copy with git history of one commit) and kyrie (the NS-580 fixture,
//     test/kyrie-fixture.ts: provider-backed, so the front door hands every read to TypeScript), grown to KYRIE_ITEMS items; and large
//     (NS-543), the same fixture at the largest adopter's size, 3,000 rows and 7,000 input files, for the few reads that grow with it.

import { cpSync, mkdtempSync, rmSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import { context } from "../apps/haystack/src/commands/kit.ts";
import { applySynonyms, booleanFlags, porcelainLine, type Call } from "../apps/haystack/src/commands/registry.ts";
import { options } from "../apps/haystack/src/commands/kit.ts";
import { loadHandlers } from "../apps/haystack/src/handlers.ts";
import { answer } from "../apps/haystack/src/report.ts";
import "../apps/haystack/src/staleness.ts";

export const KYRIE_ITEMS = 600;
export const ITERATIONS = 7;
export const MISS_ITERATIONS = 5;
/** Readings under this are timer noise (a cache hit takes 0.1 to 1 ms): they are reported as this, so 0.3 to 0.9 ms never judges. */
export const RESOLUTION_MS = 2;

/** The reads, by the name the baseline keeps. `id` is replaced by an item of the repository. */
export const READS: { name: string; argv: string[]; miss?: boolean; /** Add a line to the register before each run. */ edit?: boolean; /** Only on these repositories (default: orchard and kyrie). */ on?: string[] }[] = [
  { name: "bare", argv: [] },
  { name: "next", argv: ["next"] },
  { name: "stats", argv: ["stats"] },
  { name: "register-open", argv: ["register", "--state", "open"] },
  { name: "register-show", argv: ["register", "show", "$ID"] },
  { name: "landing", argv: ["landing"] },
  { name: "stats~miss", argv: ["stats"], miss: true },
  { name: "next~miss", argv: ["next"], miss: true },
  { name: "stats-json", argv: ["stats", "--json"] },
  { name: "stats-json~edit", argv: ["stats", "--json"], edit: true, on: ["orchard"] },
  { name: "register-show", argv: ["register", "show", "$ID"], on: ["large"] },
  { name: "next~miss", argv: ["next"], miss: true, on: ["large"] },
  { name: "verify", argv: ["verify", "--pure"], on: ["large"] },
];

/** The value at fraction `q` of the sorted samples (nearest rank, rounded down): 0.25 is the lower quartile, 0 the minimum. */
export function quantile(samples: number[], q: number): number {
  if (!samples.length) throw new Error("no samples");
  const s = [...samples].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))]!;
}

/** One reading: milliseconds to one decimal, never below RESOLUTION_MS, from a warm-up run and its timed runs (the warm-up is dropped, not averaged in). */
export function summarise(samples: number[], warmups = 1): number {
  const kept = samples.slice(warmups);
  return Math.max(RESOLUTION_MS, Math.round(quantile(kept.length ? kept : samples, 0.25) * 10) / 10);
}

/** A reading above this many times its baseline is measured again before anything judges it. Below the release gate's bound (2). */
export const SUSPECT = 1.5;
export const ROUNDS = 3;

export type Readings = Record<string, Record<string, number>>;

/** The "repo.name" keys whose reading is above `factor` times the baseline's; keys the baseline lacks are not suspect. */
export function suspects(now: Readings, baseline: Readings, factor = SUSPECT): string[] {
  const out: string[] = [];
  for (const [repo, reads] of Object.entries(now)) for (const [name, ms] of Object.entries(reads)) {
    const base = baseline[repo]?.[name];
    if (base !== undefined && ms > base * factor) out.push(`${repo}.${name}`);
  }
  return out;
}

/** The largest reading/baseline over the baseline's keys (a key with no reading counts as failing: Infinity), to two decimals. */
export function worstRatio(now: Readings, baseline: Readings): number {
  let worst = 0;
  for (const [repo, reads] of Object.entries(baseline)) for (const [name, base] of Object.entries(reads)) {
    const ms = now[repo]?.[name];
    worst = Math.max(worst, ms === undefined ? Infinity : ms / base);
  }
  return Number.isFinite(worst) ? Math.round(worst * 100) / 100 : worst;
}

/** Each key's lower reading of the two: a slow round cannot raise a number a quieter round already showed. */
export function lowest(a: Readings, b: Readings): Readings {
  const out: Readings = {};
  for (const repo of new Set([...Object.keys(a), ...Object.keys(b)])) {
    out[repo] = {};
    for (const name of new Set([...Object.keys(a[repo] ?? {}), ...Object.keys(b[repo] ?? {})])) {
      const x = a[repo]?.[name], y = b[repo]?.[name];
      out[repo]![name] = x === undefined ? y! : y === undefined ? x : Math.min(x, y);
    }
  }
  return out;
}

export interface Args { table: boolean; startup: boolean; iterations: number; worst: boolean }
export const BASELINE = join(import.meta.dir, "../ratchets/read_times.json");
export function parseArgs(argv: string[]): Args {
  const at = argv.indexOf("--iterations");
  const n = at >= 0 ? Number(argv[at + 1]) : ITERATIONS;
  if (!Number.isInteger(n) || n < 2) throw new Error("--iterations needs a whole number of at least 2");
  return { table: argv.includes("--table"), startup: argv.includes("--startup"), iterations: n, worst: argv.includes("--worst") };
}

/** Runs `hs ARGV` as bin/hs does, in this process, with its output swallowed; returns the exit code. */
async function run(root: string, argv: string[]): Promise<number> {
  const log = console.log, err = console.error, out = process.stdout.write, serr = process.stderr.write;
  console.log = console.error = () => {};
  process.stdout.write = process.stderr.write = (() => true) as typeof process.stdout.write;
  try {
    let o = options(argv, booleanFlags(COMMANDS));
    const bare = !o.words.length;
    const subject = bare ? "stats" : o.words[0]!;
    const command = COMMANDS.find(subject);
    if (!command) throw new Error(`no command ${subject}`);
    o = applySynonyms(command, o);
    const [, action, name] = o.words;
    let ctx: ReturnType<typeof context> | undefined;
    const call: Call = { commands: COMMANDS, root, o, json: o.flags.has("json"), subject, action, name, context: () => (ctx ??= context(root, o.flags.has("fresh"), o.flags.has("json"))) };
    const code = (await answer(await command.run(call), call)) ?? 2;
    if (bare) porcelainLine(COMMANDS);
    return code;
  } finally {
    console.log = log;
    console.error = err;
    process.stdout.write = out;
    process.stderr.write = serr;
  }
}

async function timeRead(root: string, argv: string[], miss: boolean, iterations: number, edit?: string): Promise<number> {
  const samples: number[] = [];
  const before = process.env.HAYSTACK_FRESH;
  if (miss) process.env.HAYSTACK_FRESH = "1";
  try {
    for (let i = 0; i < iterations + 1; i++) {
      if (edit) appendFileSync(edit, "\n");
      const at = performance.now();
      const code = await run(root, argv);
      samples.push(performance.now() - at);
      if (code !== 0) throw new Error(`hs ${argv.join(" ")} exited ${code} in ${root}`);
    }
  } finally {
    if (before === undefined) delete process.env.HAYSTACK_FRESH;
    else process.env.HAYSTACK_FRESH = before;
  }
  return summarise(samples);
}

const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, stdout: "ignore", stderr: "ignore" });

/** examples/orchard as a repository of its own, one commit. */
function orchardCopy(): string {
  const root = mkdtempSync(join(tmpdir(), "hs-timing-orchard-"));
  cpSync(join(import.meta.dir, "../examples/orchard"), root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "orchard");
  return root;
}

/** The NS-580 provider-backed fixture with `extra` more register rows the provider reads, committed. */
async function kyrieGrown(extra: number): Promise<string> {
  const { kyrie } = await import("../test/kyrie-fixture.ts");
  const root = kyrie();
  const rows = Array.from({ length: extra }, (_, i) => `| OR-${i + 4} | item ${i + 4} the ${["road", "bridge", "toll", "ferry"][i % 4]} holds | ${i % 3 ? "open" : "closed"} |\n`);
  appendFileSync(join(root, "doc/register.md"), rows.join(""));
  git(root, "add", "-A");
  git(root, "commit", "-qm", "grow");
  return root;
}

/** Process start-up, apart from the reads: the floor of N spawns. What a native front door removes. */
export function startup(tries = 7): Record<string, number> {
  const floor = (cmd: string[]) => {
    let best = Infinity;
    for (let i = 0; i < tries; i++) {
      const at = performance.now();
      Bun.spawnSync(cmd, { stdout: "ignore", stderr: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
      best = Math.min(best, performance.now() - at);
    }
    return Math.round(best);
  };
  const hs = join(import.meta.dir, "../bin/hs");
  return { "bun-alone": floor([process.execPath, "-e", "0"]), "hs-version": floor([process.execPath, hs, "--version"]) };
}

/** The repositories, built once: rounds reuse them. Remove with `rmSync` on each value. */
export async function fixtures(): Promise<Record<string, string>> {
  const { grownKyrie } = await import("../test/kyrie-fixture.ts");
  return { orchard: orchardCopy(), kyrie: await kyrieGrown(KYRIE_ITEMS), large: grownKyrie() };
}

export async function measure(roots: Record<string, string>, iterations = ITERATIONS): Promise<Readings> {
  loadHandlers();
  const out: Readings = {};
  for (const [repo, root] of Object.entries(roots)) {
    out[repo] = {};
    for (const r of READS.filter((r) => (r.on ?? ["orchard", "kyrie"]).includes(repo))) {
      const argv = r.argv.map((w) => (w === "$ID" ? "OR-2" : w));
      out[repo]![r.name] = await timeRead(root, argv, !!r.miss, r.miss || r.edit ? Math.min(MISS_ITERATIONS, iterations) : iterations, r.edit ? join(root, "docs/register.md") : undefined);
    }
  }
  return out;
}

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2));
  const roots = await fixtures();
  let by: Readings;
  let worst: number | undefined;
  try {
    by = await measure(roots, args.iterations);
    if (args.worst) {
      const baseline = JSON.parse(await Bun.file(BASELINE).text()) as Readings;
      for (let round = 1; round < ROUNDS && suspects(by, baseline).length; round++) by = lowest(by, await measure(roots, args.iterations));
      worst = worstRatio(by, baseline);
    }
  } finally {
    for (const d of Object.values(roots)) rmSync(d, { recursive: true, force: true });
  }
  if (worst !== undefined) console.log(worst);
  else if (args.table) {
    for (const [repo, reads] of Object.entries(by)) for (const [n, ms] of Object.entries(reads)) console.log(`${repo.padEnd(8)}${n.padEnd(16)}${`${ms} ms`.padStart(10)}`);
  } else console.log(JSON.stringify(by, null, 2));
  if (args.startup) console.error(`start-up (floor of 7 spawns, apart from the reads): ${JSON.stringify(startup())}`);
}
