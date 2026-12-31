// Provider adoption (issue #5): from a repository with its own control plane to a provider-backed hs gate, in
// reviewed steps. Nothing here edits the repository's own planning files.
//
//   hs adopt provider --command CMD [--oracle CMD] [--name N] [--inputs "a/** b/**"] [--apply]   NS-353: the plan
//   hs adopt parity [--json]      NS-354: the native gate and hs verify over the same mutations, in a throwaway worktree
//   hs adopt promote [--apply]    NS-357: once readiness holds, the change that makes hs verify the first gate

import { dayOf } from "./calendar.ts";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/config.ts";
import { workflow } from "./init.ts";
import { trunkName } from "./init-find.ts";
import { MISSING_DEPENDENCY, missingPath, missingPathHint, prepareWorktree, tail } from "./providercheck.ts";
import { insideRepository } from "../../../packages/provider/src/index.ts";
import { localState } from "./ledger.ts";
import { isPure } from "./state.ts";
import { pinnable, toolVersion } from "./version.ts";
import { gitOk, gitRaw, gitText } from "./git.ts";
import { selfArgv } from "./self.ts";

export const CENSUS = "ratchets/haystack-census.json";
export const SKELETON = "scripts/haystack-provider.ts";
export const TEST = "test/haystack-adoption.test.ts";
export const WORKFLOW = ".github/workflows/haystack-shadow.yml";

export interface PlannedFile {
  path: string;
  why: string;
  text: string;
  /** write: new; keep: it exists and is left alone (its text is what to merge by hand); remove: delete it. */
  action: "write" | "keep" | "remove";
}

/** NS-540: explicit configuration that decides which test files run where. */
export interface TopologyFinding {
  where: string;
  what: string;
}

/** NS-540: where the provider's validation will live, and why. */
export interface Validation {
  where: "test file" | "workflow";
  path: string;
  why: string;
}

export interface AdoptPlan {
  name: string;
  command: string;
  oracle?: string;
  /** NS-540: the explicit test lane / shard configuration found (empty when there is none). */
  topology: TopologyFinding[];
  validation: Validation;
  files: PlannedFile[];
  notes: string[];
  next: string[];
}

const q = (s: string) => JSON.stringify(s);

function trunk(root: string): string {
  const r = Bun.spawnSync(["git", "symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { cwd: root, stdout: "pipe", stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString().trim().replace(/^origin\//, "") : "main";
}

function manager(root: string): string | undefined {
  for (const [file, m] of [["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"], ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"]] as const) if (existsSync(join(root, file))) return m;
  return existsSync(join(root, "package.json")) ? "bun" : undefined;
}

/** NS-476: the [adopt] lines for what a throwaway worktree needs; link is written only when it can work, and a setup is only suggested. */
function worktreeNeeds(root: string): string {
  const locked = ["bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"].some((f) => existsSync(join(root, f)));
  const link = existsSync(join(root, "node_modules")) && locked ? `link = ["node_modules"]   # git-ignored paths symlinked from this checkout into each throwaway worktree (hs adopt parity, hs provider check)` : `# link = ["node_modules"]   # git-ignored paths symlinked from this checkout into each throwaway worktree`;
  return `${link}\n# setup = "${manager(root) === "bun" ? "bun install --frozen-lockfile" : "…"}"   # or a declared command run once in each throwaway worktree, after the links`;
}

const read = (root: string, path: string): string | undefined => {
  try {
    return readFileSync(join(root, path), "utf8");
  } catch {
    return undefined;
  }
};

/**
 * NS-540: explicit test lane or shard configuration: a lanes/shards file under a test directory, bunfig.toml's test
 * roots and ignore patterns, CI workflows that shard or split the suite, a package script that splits the file list.
 * A file added under the tests changes which lane or shard runs what (a modulo shard moves every file after it).
 */
export function testTopology(root: string): TopologyFinding[] {
  const found: TopologyFinding[] = [];
  for (const dir of ["test", "tests", "__tests__", "."])
    for (const f of ["lanes.json", "lanes.toml", "lanes.yml", "shards.json", "test-lanes.json"]) {
      const path = dir === "." ? f : `${dir}/${f}`;
      if (existsSync(join(root, path))) found.push({ where: path, what: "a lane file: it says which test files run in which lane" });
    }
  const bunfig = read(root, "bunfig.toml");
  const section = bunfig && /^\[test\][^\n]*\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(bunfig)?.[1];
  for (const key of ["root", "pathIgnorePatterns"]) if (section && new RegExp(`^\\s*${key}\\s*=`, "m").test(section)) found.push({ where: "bunfig.toml", what: `[test] ${key}: it chooses which paths are tests` });
  const shardWord = /--shard\b|\bshards?\b|\bsharded\b/i;
  for (const dir of [".github/workflows"]) {
    let names: string[] = [];
    try {
      names = new Bun.Glob("*.{yml,yaml}").scanSync({ cwd: join(root, dir) }) as unknown as string[];
      names = [...names].sort();
    } catch {}
    for (const n of names) {
      if (n === WORKFLOW.split("/").pop()) continue;
      const text = read(root, `${dir}/${n}`) ?? "";
      const hit = text.split("\n").find((l) => !l.trim().startsWith("#") && shardWord.test(l));
      if (hit) found.push({ where: `${dir}/${n}`, what: `CI splits the suite (${hit.trim().slice(0, 70)})` });
    }
  }
  try {
    const scripts = JSON.parse(read(root, "package.json") ?? "{}").scripts ?? {};
    for (const [k, v] of Object.entries<string>(scripts))
      if (typeof v === "string" && /--shard\b|\bshards?\b|test-lane|lanes?\.json|\bsplit\b.*\btests?\b/i.test(v)) found.push({ where: `package.json scripts.${k}`, what: `a script that splits or selects the test file list (${v.slice(0, 60)})` });
  } catch {}
  return found;
}

/** NS-537: the repository's own test timeout in ms, when it declares one: bunfig.toml [test] timeout, or --timeout in a test script. */
export function testTimeout(root: string): number | undefined {
  const bunfig = read(root, "bunfig.toml");
  const section = bunfig && /^\[test\][^\n]*\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(bunfig)?.[1];
  const m = section && /^\s*timeout\s*=\s*([\d_]+)/m.exec(section);
  if (m) return Number(m[1]!.replace(/_/g, ""));
  try {
    const scripts = JSON.parse(read(root, "package.json") ?? "{}").scripts ?? {};
    for (const v of Object.values<string>(scripts)) {
      const t = typeof v === "string" && /\bbun\s+test\b[^&|;]*--timeout[= ]\s*(\d+)/.exec(v);
      if (t) return Number(t[1]);
    }
  } catch {}
  return undefined;
}

/** NS-537: a generous explicit timeout where the repository declares none (bun's own default is 5 s: a cold run crosses it). */
export const TEST_TIMEOUT_MS = 60_000;

/** NS-353: every file adoption would write, and why. Writes nothing. */
export function planAdoption(root: string, opts: { command?: string; name?: string; oracle?: string; inputs?: string[]; testFile?: boolean }): AdoptPlan {
  const name = opts.name ?? "native";
  const command = opts.command ?? `bun ${SKELETON}`;
  const notes: string[] = [];
  const files: PlannedFile[] = [];
  const plan = (path: string, why: string, text: string) => files.push({ path, why, text, action: existsSync(join(root, path)) ? "keep" : "write" });

  const inputs = opts.inputs?.length ? `inputs = [${opts.inputs.map(q).join(", ")}]` : `# inputs = ["doc/**", "features/**"]   # the files it reads: a result is reused until they change`;
  plan(
    ".haystack",
    `the provider is the authority for the register and the atlas; hs reads what ${name} prints and never edits the files it reads`,
    `# Written by hs adopt provider (issue #5). ${name} is the authority: hs reads what it prints, judges it, and keeps
# the census of its IDs. hs provider check --name ${name} checks it; hs adopt parity compares it with the native gate.
[register]
sources = ["provider:${name}"]

[atlas]
source = "provider:${name}"

[provider.${name}]
description = "the repository's own control plane, read as a provider"
command = ${q(command)}
${inputs}
census = ${q(CENSUS)}

[adopt]
provider = ${q(name)}
${opts.oracle ? `oracle = ${q(opts.oracle)}   # the native gate: migration evidence, not a second authority` : `# oracle = "…"   # the repository's own gate, compared by hs adopt parity and hs shadow`}
${worktreeNeeds(root)}
# How to remove one identity of each kind, for hs adopt parity (run in a throwaway worktree, never here). hs removes
# an item by its file and line, and a pin by its proof's test line, when the provider gives them.
# [adopt.mutations]
# missing_capability = "…"
`,
  );
  if (files[0]!.action === "keep") notes.push(".haystack exists: it is left alone; merge the sections above by hand");

  if (!opts.command)
    plan(
      SKELETON,
      "no provider command was given: a self-contained skeleton that prints a valid, empty manifest; map your own readers into it",
      `// The repository's provider, written by hs adopt provider: map what your own readers know into items, pins and
// capabilities with authored, stable IDs. It imports nothing, so it runs wherever bun does. The few lines under the
// mapping are the schema-1 wire format (sorted lists, counts, set digests); leave them be.
// Check it with: hs provider check --name ${name}
type Capability = {
  id: string; // authored and stable
  title?: string;
  description?: string;
  path?: string[]; // its place in the map, as headings from the top: ["Play", "Travel"]
};
type Item = {
  id: string; // authored and stable: never a line number, the words of the claim, a file path or a test name
  what: string; // one line: what the item is
  state: string; // open, active, closed or held, or a word of the repository's own named in .haystack [register] states
  kind?: string; // defect, requirement, initiative, ...; hs's default is "requirement"
  pri?: string; // priority, named "pri" (not "priority"): S0-S3, P0-P3, critical/major/minor/trivial, high/medium/low or a number
  capability?: string; // the id of the capability it concerns
  file?: string; // where the item is written, relative to the repository root (shown in findings in place of an index)
  line?: number; // the line in that file
  said?: string; // the state or note as the repository words it ("in progress", "wontfix"): shown as written
  date?: string; // when it was opened, YYYY-MM-DD; leave it out when unknown
  section?: string; // the heading or group it sits under
  owner?: string; // who holds it: human, agent, a name
  needs?: string[]; // ids of items it waits on
  source?: string; // the document it lives in
};
type Pin = {
  id: string; // authored and stable
  capability: string; // a capability id from the list above
  claim: string; // the sentence that is true or not
  holds: boolean; // whether it holds now
  proofs: { file: string; test: string }[]; // at least one: the file, and the test, scenario or check in it
  detail?: string[]; // why it does not hold, when it does not
};

const capabilities: Capability[] = []; // e.g. { id: "wayfinding", title: "Wayfinding", path: ["Play", "Travel"] }
const items: Item[] = []; // e.g. { id: "OR-162", what: "…", state: "open", kind: "defect", pri: "S1", capability: "wayfinding", file: "doc/bugs.md", line: 12, owner: "human" }
// A pin maps a claim to its proof, and a capability groups them; for each feature of yours that says "this holds":
//   pins.push({ id: "wayfinding/route-is-continuous", capability: "wayfinding", claim: "a route has no gaps", holds: true,
//     proofs: [{ file: "features/travel.feature", test: "route is continuous" }] });
// Where an identity is DECLARED may differ from where its proof is: give it \`declared: { file, line }\` (1-based) on a pin,
// item or capability, and hs adopt parity removes that line for its "missing …" case (else the proof's test line, or the item's file and line).
//   capabilities.push({ id: "wayfinding", title: "Wayfinding", path: ["Play", "Travel"] });
// Claims the repository makes that carry NO authored id yet (NS-539): list them here, never give them an id yourself.
// hs adopt ids counts them and suggests ids for a person to review; it derives nothing from prose, test names, paths or lines.
const unidentified: { kind: "pin" | "item" | "capability"; file: string; line: number; text: string; under?: string }[] = []; // e.g. { kind: "pin", file: "features/travel.feature", line: 12, text: "a ford can be crossed", under: "wayfinding" }
const pins: Pin[] = []; // e.g. { id: "wayfinding/route-is-continuous", capability: "wayfinding", claim: "…", holds: true, proofs: [{ file: "features/travel.feature", test: "route is continuous" }] }

// The wire format: stdout is exactly one JSON manifest; anything for people goes to stderr.
const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const digest = (xs: { id: string }[]) => \`sha256:\${new Bun.CryptoHasher("sha256").update([...new Set(xs.map((x) => x.id))].sort().join("\\n")).digest("hex")}\`;
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
const sorted = { capabilities: byId(capabilities), items: byId(items), pins: byId(pins) };
const summary = {
  items: items.length, pins: pins.length, capabilities: capabilities.length,
  item_set: digest(items), pin_set: digest(pins), capability_set: digest(capabilities),
};

console.error(\`${name}: \${items.length} items, \${pins.length} pins, \${capabilities.length} capabilities\`);
console.log(JSON.stringify({ schema: 1, revision, summary, ...sorted, ...(unidentified.length ? { unidentified } : {}) }));
`,
    );

  // NS-540: with explicit lane or shard configuration, a new test file changes which lane or shard runs what, so none
  // is written unless asked (--test-file); the validation then lives in the workflow, outside the test tree.
  const topology = testTopology(root);
  const wantTest = manager(root) && (!topology.length || opts.testFile);
  let validation: Validation;
  if (wantTest) {
    const timeout = testTimeout(root);
    validation = { where: "test file", path: TEST, why: topology.length ? "written because --test-file asked; it changes test membership (see the configuration found)" : "no test lane or shard configuration found: the contract is checked in the repository's own tests" };
    plan(
      TEST,
      `the provider's contract, checked in this repository's own tests (and, with HS_ADOPTION_PARITY=1, parity with the native gate); ${timeout ? `its timeout is the repository's own, ${timeout} ms` : `no repository timeout is declared, so each test takes ${TEST_TIMEOUT_MS / 1000} s, not bun's 5 s`}`,
      adoptionTest(name, timeout ?? TEST_TIMEOUT_MS),
    );
  } else {
    validation = { where: "workflow", path: WORKFLOW, why: topology.length ? "this repository configures test lanes or shards: a new test file would change which lane or shard runs what, so the check runs from the workflow, outside the test tree (hs adopt provider --test-file writes the test file anyway)" : "no package.json: no test file; the workflow runs hs provider check" };
    if (topology.length) notes.push(`not written: ${TEST}. Found test lane or shard configuration (${topology.map((t) => t.where).join(", ")}): a new test file would change lane or shard membership, as it did on Kyrie. The workflow step "hs provider check --name ${name}" validates the provider instead; pass --test-file to write ${TEST} anyway`);
    else notes.push(`no package.json: no test skeleton; run hs provider check --name ${name} in CI instead`);
  }

  const pin = pinnable();
  if (!pin) notes.push("this hs is not a clean commit, so the workflow installs an unpinned hs: adopt from a tagged hs to pin it");
  const deps: Record<string, string> = { bun: "bun install --frozen-lockfile", npm: "npm ci", pnpm: "npx pnpm install --frozen-lockfile", yarn: "npx yarn install --frozen-lockfile" };
  const m = manager(root);
  plan(
    WORKFLOW,
    `informational CI: on every push to ${trunk(root)} and pull request, hs checks the provider and records hs verify beside the native gate. It is never required; hs adopt promote proposes that, later`,
    `# Written by hs adopt provider: hs watches beside the repository's own gate and decides nothing. This job is
# informational (continue-on-error); hs shadow report --gate-readiness says when the evidence is enough.
name: haystack-shadow
on:
  push:
    branches: [${trunk(root)}]
  pull_request:
permissions:
  contents: read
jobs:
  shadow:
    runs-on: ubuntu-latest
    continue-on-error: true
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: oven-sh/setup-bun@v2
${m && deps[m] ? `      - run: ${deps[m]}\n` : ""}      - run: bun install --global github:jweissman/needlestack${pin ? `#${pin}   # hs ${toolVersion().version}, pinned` : "   # pin one with #REVISION (hs --version)"}
      - run: hs --version
      # The window's observations, kept between runs (they live in .git/haystack, outside the working tree).
      - uses: actions/cache/restore@v4
        with:
          path: .git/haystack/*.ndjson
          key: haystack-shadow-\${{ github.run_id }}
          restore-keys: haystack-shadow-
      - run: hs provider check --name ${name} --no-worktree
      - run: hs shadow --adoption   # hs verify and the native gate at this revision, both kept
      - if: github.event_name == 'push'
        run: hs adopt parity   # the mutation matrix, in a throwaway worktree
      - run: hs shadow report --gate-readiness || true
      - if: always()
        uses: actions/cache/save@v4
        with:
          path: .git/haystack/*.ndjson
          key: haystack-shadow-\${{ github.run_id }}
`,
  );

  const next = [
    `hs provider check --name ${name}        the provider keeps the contract`,
    "hs verify                               cold: runs it once, judges, accepts the first snapshot",
    `hs ratchets --update                    writes the census of its IDs to ${CENSUS}: commit it`,
    `hs adopt parity                         ${opts.oracle ? "the native gate and hs verify over the same mutations" : "needs [adopt] oracle: the native gate to compare with"}`,
    "hs shadow --adoption, then hs shadow report --gate-readiness      evidence per revision, and what still blocks promotion",
  ];
  return { name, command, ...(opts.oracle ? { oracle: opts.oracle } : {}), topology, validation, files, notes, next };
}

/** NS-537: the generated contract test. It asserts the exit status, with stderr, before it parses stdout, and never rides bun's 5 s default. */
function adoptionTest(name: string, timeout: number): string {
  return `// Written by hs adopt provider: the ${name} provider keeps hs's provider contract. Skipped where hs is not installed.
import { expect, test } from "bun:test";

// The repository's own timeout where it declares one, else a generous explicit one: a cold run (the repository's
// bootstrap, a cold cache) crosses bun's 5 s default, and the test then parsed nothing and said "JSON parse error".
const TIMEOUT = ${timeout};

// Runs hs, and fails with its exit status and stderr (before anything is parsed) when it did not exit 0.
function hs(...args: string[]) {
  const r = Bun.spawnSync(["hs", ...args], { stdout: "pipe", stderr: "pipe", timeout: TIMEOUT - 1000 });
  const stdout = r.stdout.toString();
  const stderr = r.stderr.toString();
  expect(r.exitCode, \`hs \${args.join(" ")} exited \${r.exitCode}\${r.signalCode ? \` (\${r.signalCode}: past \${TIMEOUT - 1000} ms?)\` : ""}\\nstderr: \${stderr.trim() || "(empty)"}\\nstdout: \${stdout.slice(0, 600) || "(empty)"}\`).toBe(0);
  return JSON.parse(stdout);
}

test.skipIf(!Bun.which("hs"))("the ${name} provider holds hs's provider contract", () => {
  const report = hs("provider", "check", "--name", ${q(name)}, "--no-worktree", "--json");
  expect(report.checks.filter((c: { verdict: string }) => c.verdict === "fails")).toEqual([]);
}, TIMEOUT);

// Opt-in (it makes a throwaway worktree and runs both gates over every case). It fails when a required case did not run,
// not only when an executed one disagrees: agreement over some of the cases is not parity.
test.skipIf(!Bun.which("hs") || !process.env.HS_ADOPTION_PARITY)("hs verify and the native gate agree on every mutation, and every required case ran", () => {
  const run = Bun.spawnSync(["hs", "adopt", "parity", "--json"], { stdout: "pipe", stderr: "pipe", timeout: TIMEOUT * 5 - 1000 });
  const out = run.stdout.toString();
  // Exit 1 is a disagreement, an incomplete run or a baseline that fails; the report on stdout says which. Anything that is not a report is an error.
  if (!out.trim().startsWith("{")) throw new Error(\`hs adopt parity printed no report (exit \${run.exitCode}): \${run.stderr.toString().trim() || "(empty stderr)"}\`);
  const report = JSON.parse(out);
  expect(report.cases.filter((c: { verdict: string }) => c.verdict === "disagree")).toEqual([]);
  expect(report.completeness.not_run, \`required cases that did not run (hs adopt parity says why): \${report.completeness.not_run.join(", ")}\`).toEqual([]);
  expect(report.established).toBe(true);
  expect(run.exitCode, run.stderr.toString()).toBe(0);
}, TIMEOUT * 5);
`;
}

export function renderPlan(p: AdoptPlan, applied = false): string {
  const out = [`ADOPT PROVIDER  ${p.name}: ${p.command}${p.oracle ? `  ·  oracle: ${p.oracle}` : ""}`, ""];
  out.push(`  validation lives in: ${p.validation.where} ${p.validation.path}`, `         ${p.validation.why}`);
  for (const t of p.topology ?? []) out.push(`         found ${t.where}: ${t.what}`);
  out.push("");
  for (const f of p.files) {
    out.push(`  ${f.action === "write" ? (applied ? "wrote" : "write") : "keep "}  ${f.path}`, `         ${f.why}`);
    if (!applied && f.action === "write") out.push(...f.text.trimEnd().split("\n").map((l) => `         │ ${l}`));
    out.push("");
  }
  for (const n of p.notes) out.push(`  ! ${n}`);
  out.push(`  The census is not written now: hs ratchets --update writes it after the first verify, on purpose.`);
  out.push("", applied ? "next:" : "dry run: --apply writes only the files marked write. Then:", ...p.next.map((n) => `  ${n}`));
  return out.join("\n");
}

/** Writes the planned new files (and removes those planned for removal); an existing file is never overwritten. */
export function applyAdoption(root: string, p: { files: PlannedFile[] }): string[] {
  const written: string[] = [];
  for (const f of p.files) {
    if (f.action === "remove") {
      if (existsSync(join(root, f.path))) (rmSync(join(root, f.path)), written.push(`removed ${f.path}`));
      continue;
    }
    if (f.action !== "write" || existsSync(join(root, f.path))) continue;
    mkdirSync(dirname(join(root, f.path)), { recursive: true });
    writeFileSync(join(root, f.path), f.text);
    written.push(f.path);
  }
  return written;
}

// ── NS-354: parity with the native gate ─────────────────────────────────────────────────────────────────────────

export interface Disposition {
  exit: number;
  /** NS-538: how long this run took. */
  ms?: number;
  /** Whether it failed. */
  fails: boolean;
  /** Which of the case's vanished identities its output names. */
  names: string[];
  /** hs: the rules that did not hold. */
  families?: string[];
  /** The last lines of stderr (stdout when there is none): why it failed. */
  tail?: string[];
}

/** NS-476: one side of the unchanged case, when it did not pass. */
export interface BaselineFailure {
  side: "hs" | "native gate" | "provider" | "worktree setup";
  /** What it ran or what failed. */
  what: string;
  exit?: number;
  lines: string[];
}

export interface ParityCase {
  case: string;
  /** source: the repository's files change; provider: only what hs reads changes; state: hs's own cache. */
  kind: "source" | "provider" | "state";
  /** Identities the provider stopped giving after the mutation. */
  removed: string[];
  hs?: Disposition;
  oracle?: Disposition;
  /**
   * agree; stricter (a mutation meant to be caught: hs fails and the native gate passes, so hs catches what native misses; not a blocker);
   * disagree (exit differs, or a gate does not name what vanished); not run (and why); ineffective (NS-580: the mutation ran
   * and the provider still gives every identity: it says what was removed and where the declaration appears to be); not judged (NS-476: the
   * unchanged case did not pass on both sides, so nothing can be told from a mutation); baseline fails (the unchanged
   * case itself, when it does not pass on both sides).
   */
  verdict: "agree" | "stricter" | "disagree" | "not run" | "ineffective" | "not judged" | "baseline fails";
  why: string;
  /** NS-625: a stricter case counts only when the repository declared why (`stricter` in [adopt.mutations.missing_KIND]); absent in earlier runs (read as counted). */
  counted?: boolean;
  /** NS-625: the declared reason, kept when a stricter case counts. */
  stricter?: string;
}

export interface ParityRun {
  schema: 1;
  at: string;
  revision: string;
  tool: string;
  provider: string;
  oracle?: string;
  cases: ParityCase[];
  disagreements: number;
  /**
   * NS-476: false when the unchanged case did not pass on both sides: no case was judged, and the run is not
   * parity. Absent in runs recorded before this existed (read as established).
   */
  established?: boolean;
  /**
   * NS-534: how much of the matrix ran. `required` is every case hs adopt parity names; `run` those with a verdict (not
   * "not run", "ineffective", "not judged" or "baseline fails"); `not_run` the rest, in case order. Absent in earlier runs.
   */
  completeness?: Completeness;
  /** NS-534: true when no executed case disagrees. Agreement is not parity: established also needs completeness. */
  agreement?: boolean;
  baseline?: { failures: BaselineFailure[]; next: string[] };
  /**
   * NS-538: where the time went, so lane placement and optimisation are obvious. `setup_ms` is the worktree and
   * [adopt] link / setup (repository bootstrap); `census_ms` makes a census not yet committed; `provider_ms` is every
   * run of the provider command; each case's own hs and oracle runs carry `ms`.
   */
  timings?: { setup_ms: number; census_ms: number; provider_ms: number; provider_runs: number; hs_ms: number; oracle_ms: number; total_ms: number };
}

export interface Completeness {
  required: number;
  run: number;
  not_run: string[];
}

const UNRUN: ParityCase["verdict"][] = ["not run", "ineffective", "not judged", "baseline fails"];

/** NS-534: what ran of the required cases (the one list, CASES), from the cases as recorded. */
export function completenessOf(cases: ParityCase[]): Completeness {
  const not_run = CASES.filter((name) => { const c = cases.find((x) => x.case === name); return !c || UNRUN.includes(c.verdict) || (c.verdict === "stricter" && c.counted === false); });
  return { required: CASES.length, run: CASES.length - not_run.length, not_run: [...not_run] };
}

/** The one list of cases a parity run must run: shadow readiness reads it too. */
export const CASES = ["unchanged", "cold", "warm", "missing item", "missing pin", "missing capability", "provider failure", "malformed output", "truncated output", "changed input", "linked worktree", "recovery"] as const;

type Declared = { file: string; line: number };
/** NS-629: where the provider says an identity is declared (see packages/provider's Declaration). */
type Given = { path: string; locator?: string; line?: number; json?: boolean };
type Kind = "item" | "pin" | "capability";
interface Manifest {
  items?: { id: string; state?: string; file?: string; line?: number; declared?: Declared; declaration?: Given }[];
  pins?: { id: string; declared?: Declared; declaration?: Given; proofs?: { file: string; test: string }[] }[];
  capabilities?: { id: string; declared?: Declared; declaration?: Given }[];
}

function provided(cwd: string, command: string): { exit: number; ms: number; stderr: string; ids: Set<string>; manifest?: Manifest } {
  const t = performance.now();
  const r = Bun.spawnSync(["sh", "-c", command], { cwd, stdout: "pipe", stderr: "pipe" });
  const base = { exit: r.exitCode ?? 1, ms: Math.floor(performance.now() - t), stderr: r.stderr.toString() };
  try {
    const m = JSON.parse(r.stdout.toString());
    return { ...base, ids: new Set([...(m.items ?? []), ...(m.pins ?? []), ...(m.capabilities ?? [])].map((x: { id: string }) => x.id)), manifest: m };
  } catch {
    return { ...base, ids: new Set() };
  }
}

function run(argv: string[], cwd: string): { exit: number; ms: number; out: string; err: string } {
  const t = performance.now();
  const r = Bun.spawnSync(argv, { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  return { exit: r.exitCode ?? 1, ms: Math.floor(performance.now() - t), out: `${r.stdout.toString()}\n${r.stderr.toString()}`, err: r.stderr.toString() || r.stdout.toString() };
}

function disposition(r: { exit: number; ms?: number; out: string; err?: string }, removed: string[], families = false): Disposition {
  const d: Disposition = { exit: r.exit, ...(r.ms !== undefined ? { ms: r.ms } : {}), fails: r.exit !== 0, names: removed.filter((id) => r.out.includes(id)) };
  if (r.exit !== 0 && r.err !== undefined) d.tail = tail(r.err);
  if (families) {
    const last = r.out.trim().split("\n").reverse().find((l) => l.startsWith("{") && l.includes('"evidence"'));
    try {
      const verdicts = JSON.parse(last ?? "").outputs?.evidence?.verdicts ?? [];
      d.families = verdicts.filter((v: { outcome: string }) => v.outcome !== "holds").map((v: { rule: string }) => v.rule);
    } catch {}
  }
  return d;
}

/** Deletes one line of a file in the worktree (1-based); false when there is no such line. */
function deleteLine(cwd: string, file: string, line: number): boolean {
  const path = join(cwd, file);
  if (!existsSync(path)) return false;
  const lines = readFileSync(path, "utf8").split("\n");
  if (line < 1 || line > lines.length) return false;
  lines.splice(line - 1, 1);
  writeFileSync(path, lines.join("\n"));
  return true;
}

/**
 * NS-628: deletes the whole JSON object that holds `line` (an id field), with the comma that would otherwise break the file, so
 * the file still parses. Returns the 1-based lines the object spanned, or undefined when no enclosing object can go (the root, or no object).
 */
function removeJsonObject(cwd: string, file: string, line: number): { from: number; to: number } | undefined {
  const path = join(cwd, file);
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8");
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  if (line < 1 || line > starts.length) return undefined;
  const lineStart = starts[line - 1]!;
  const lineEnd = line < starts.length ? starts[line]! : text.length;
  const key = /"[^"]*"\s*:/.exec(text.slice(lineStart, lineEnd));
  const at = lineStart + (key?.index ?? text.slice(lineStart, lineEnd).search(/\S/));
  const open: { ch: string; at: number }[] = [];
  let best: { s: number; e: number } | undefined;
  for (let i = 0, inStr = false; i < text.length; i++) {
    const c = text[i]!;
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{" || c === "[") open.push({ ch: c, at: i });
    else if (c === "}" || c === "]") {
      const o = open.pop();
      if (o && o.ch === "{" && o.at < at && at < i && open.length && (!best || i - o.at < best.e - best.s)) best = { s: o.at, e: i };
    }
  }
  if (!best) return undefined;
  let { s, e } = best;
  const lineOf = (o: number) => starts.findLastIndex((x) => x <= o) + 1;
  const from = lineOf(s);
  const to = lineOf(e);
  // A value of a key: the key goes with it.
  let b = s - 1;
  while (b >= 0 && /\s/.test(text[b]!)) b--;
  if (text[b] === ":") {
    b--;
    while (b >= 0 && /\s/.test(text[b]!)) b--;
    if (text[b] === '"') {
      b--;
      while (b >= 0 && !(text[b] === '"' && text[b - 1] !== "\\")) b--;
      s = b;
    }
  }
  let after = e + 1;
  while (after < text.length && /[ \t]/.test(text[after]!)) after++;
  let out: string;
  if (text[after] === ",") {
    // Not the last: it goes with its comma, and its own lines when it has them to itself.
    let end = after + 1;
    let begin = s;
    while (begin > 0 && /[ \t]/.test(text[begin - 1]!)) begin--;
    const rest = /^[ \t]*\r?\n/.exec(text.slice(end));
    if ((begin === 0 || text[begin - 1] === "\n") && rest) (end += rest[0].length);
    else begin = s;
    out = text.slice(0, begin) + text.slice(end);
  } else {
    // The last: the comma before it goes.
    let p = s - 1;
    while (p >= 0 && /\s/.test(text[p]!)) p--;
    out = text.slice(0, text[p] === "," ? p : s) + text.slice(e + 1);
  }
  writeFileSync(path, out);
  return { from, to };
}

const spanOf = (file: string, from: number, to: number) => `${file}:${from === to ? from : `${from}-${to}`}`;

/**
 * Removes a declaration in the worktree: its line, or (NS-628) the whole JSON object holding it. `json` true demands the object;
 * "auto" takes it for an id field of a .json file. Names the span removed, or undefined when nothing could go.
 */
function removeDeclaration(cwd: string, d: Declaration, json: boolean | "auto"): { span: string; json: boolean } | undefined {
  const wantJson = json === true || (json === "auto" && d.path.endsWith(".json") && /^\s*\{?\s*"[^"]+"\s*:\s*"/.test(d.text));
  if (wantJson) {
    const r = removeJsonObject(cwd, d.path, d.line);
    if (r) return { span: spanOf(d.path, r.from, r.to), json: true };
    if (json === true) return undefined;
  }
  return deleteLine(cwd, d.path, d.line) ? { span: `${d.path}:${d.line}`, json: false } : undefined;
}

// ── NS-580: where an identity is declared, and mutations the repository can keep ────────────────────────────────

/** Where one identity is authoritatively declared: 1-based line and that line's text. */
export interface Declaration {
  path: string;
  line: number;
  text: string;
  /** found: hs tried candidate lines; configured: the repository's [adopt.mutations.missing_KIND] declared. */
  source: "found" | "configured" | "provider";
}

/** Candidate lines tried per kind by `hs adopt mutations check`: the best-ranked few, each one provider run. */
export const MAX_TRIES = 6;
/** NS-626: a text input of any ordinary size is searched line by line; only a file past this is skipped (a binary file always is). */
const MAX_FILE_BYTES = 200_000_000;

const kindIds = (m: Manifest | undefined, kind: Kind): string[] => (kind === "item" ? m?.items : kind === "pin" ? m?.pins : m?.capabilities)?.map((x) => x.id) ?? [];
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const named = (id: string) => new RegExp(`(?<![\\w-])${escapeRe(id)}(?![\\w-])`);
const lineCount = (n: number) => `${n} line${n === 1 ? "" : "s"}`;

type DeclaredSpec = { file: string; line?: number; locator?: string; json?: boolean };
const specOf = (config: HaystackConfig, kind: Kind) => config.adopt?.mutations?.[`missing_${kind}`];
/** NS-625: the repository's reason for a stricter census of this kind, when it declared one. */
const stricterOf = (spec: ReturnType<typeof specOf>): string | undefined => (typeof spec === "object" && typeof spec?.stricter === "string" && spec.stricter.trim() ? spec.stricter.trim() : undefined);
const STRICTER_LINE = (kind: Kind) => `[adopt.mutations.missing_${kind}]\nstricter = "why hs holds this census and the native gate does not"`;

/**
 * NS-629: the declaration the provider gives for a kind, as a spec: the `id`'s own when it has one, else the first
 * identity of the kind that has one (an open item first). The repository's configured declaration always wins over it.
 */
function givenSpec(m: Manifest | undefined, kind: Kind, id?: string): DeclaredSpec | undefined {
  const list: { id: string; state?: string; declaration?: Given }[] = (kind === "item" ? m?.items : kind === "pin" ? m?.pins : m?.capabilities) ?? [];
  const x = list.find((e) => e.id === id && e.declaration) ?? list.find((e) => e.declaration && e.state === "open") ?? list.find((e) => e.declaration);
  const d = x?.declaration;
  return d && typeof d.path === "string" ? { file: d.path, ...(d.locator !== undefined ? { locator: d.locator } : {}), ...(d.line !== undefined ? { line: d.line } : {}), ...(d.json ? { json: true } : {}) } : undefined;
}

/** A declaration, found in the worktree: its line, or the first line holding its locator. */
function resolveDeclared(cwd: string, d: DeclaredSpec, source: "configured" | "provider" = "configured"): { decl: Declaration } | { why: string } {
  if (!insideRepository(d.file)) return { why: `declared names ${d.file}, which is not a path inside the repository` };
  const path = join(cwd, d.file);
  if (!existsSync(path)) return { why: `${d.file} does not exist` };
  if (d.locator === undefined && d.line === undefined) return { why: `declared names ${d.file} but neither a line nor a locator` };
  const lines = readFileSync(path, "utf8").split("\n");
  const at = d.locator !== undefined ? lines.findIndex((l) => l.includes(d.locator!)) + 1 : (d.line ?? 0);
  if (at < 1 || at > lines.length) return { why: d.locator !== undefined ? `no line of ${d.file} contains ${JSON.stringify(d.locator)}` : `${d.file} has no line ${d.line} (${lineCount(lines.length)})` };
  return { decl: { path: d.file, line: at, text: lines[at - 1]!, source } };
}

/** NS-627: a line that declares `id` by its form (not merely mentions it): `"id": "x"` / `id: x` value, a table's first cell, a bare @tag. */
function structural(t: string, id: string): boolean {
  const e = escapeRe(id);
  return new RegExp(`^["']?[\\w.-]+["']?\\s*:\\s*["']${e}["'],?$`).test(t) || new RegExp(`^(-\\s*)?["']?[\\w.-]+["']?\\s*:\\s*${e}$`).test(t) || new RegExp(`^\\{?\\s*["'][\\w.-]+["']\\s*:\\s*["']${e}["']`).test(t) || new RegExp(`^\\|\\s*${e}\\s*\\|`).test(t) || new RegExp(`^@${e}\\s*$`).test(t);
}

/**
 * The lines of the provider's declared inputs that name `id`, best first. A proof file only cites an identity, so
 * it is never a candidate; a comment, a late mention and the provider's own script rank lower.
 */
function candidatesFor(cwd: string, id: string, inputs: string[] | undefined, exclude: Set<string>, command: string): Declaration[] {
  const files = new Set<string>();
  if (inputs?.length) for (const g of inputs) for (const f of new Bun.Glob(g).scanSync({ cwd, onlyFiles: true })) files.add(f);
  else for (const f of (gitRaw(cwd, "ls-files") ?? "").split("\n").filter(Boolean)) files.add(f);
  const script = new Set(command.split(/\s+/).filter((t) => existsSync(join(cwd, t))));
  const re = named(id);
  const found: { d: Declaration; score: number }[] = [];
  for (const f of [...files].sort()) {
    if (exclude.has(f) || f.startsWith("node_modules/") || f.startsWith(".git/")) continue;
    let text: string;
    try {
      const buf = readFileSync(join(cwd, f));
      if (buf.length > MAX_FILE_BYTES || buf.includes(0)) continue;
      text = buf.toString("utf8");
    } catch {
      continue;
    }
    if (!text.includes(id)) continue; // a large file with no mention costs one scan, not a line loop
    text.split("\n").forEach((l, i) => {
      if (!l.includes(id) || !re.test(l)) return;
      const t = l.trim();
      const comment = /^(#|\/\/|\*|\/\*|--|<!--)/.test(t);
      const score = l.indexOf(t) + t.indexOf(id) + (comment ? 1000 : 0) + (script.has(f) ? 2000 : 0) + t.length / 1000;
      // NS-627: structure before prose: a JSON or YAML id value, a table's first cell, a bare @tag; the provider's own script last.
      const tier = script.has(f) ? 2 : !comment && structural(t, id) ? 0 : 1;
      found.push({ d: { path: f, line: i + 1, text: l, source: "found" }, score: tier * 100_000 + score });
    });
  }
  return found.sort((a, b) => a.score - b.score).map((x) => x.d);
}

/** What a mutation changed in the worktree, from git: the lines it deleted, as `file:3` or `file:3-4`, and their text. */
function changedLines(cwd: string): { where: string; deleted: { path: string; line: number; text: string }[] } {
  const diff = (gitRaw(cwd, "diff", "-U0", "--no-color") ?? "");
  const spans: string[] = [];
  const deleted: { path: string; line: number; text: string }[] = [];
  let path = "";
  let old = 0;
  for (const l of diff.split("\n")) {
    const f = /^--- a\/(.*)$/.exec(l);
    if (f) path = f[1]!;
    const h = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(l);
    if (h) {
      old = Number(h[1]);
      const n = h[2] === undefined ? 1 : Number(h[2]);
      spans.push(n ? `${path}:${old}${n > 1 ? `-${old + n - 1}` : ""}` : path);
      continue;
    }
    if (l.startsWith("-") && !l.startsWith("---") && path) deleted.push({ path, line: old++, text: l.slice(1) });
  }
  return { where: [...new Set(spans)].join(", ") || "nothing", deleted };
}

/** The ineffective verdict's words (NS-580), once the worktree is clean again so line numbers mean the checkout's. */
function ineffectiveWhy(cwd: string, kind: Kind, base: ReturnType<typeof provided>, inputs: string[] | undefined, command: string, mutation: ReturnType<typeof changedLines>): { why: string; id: string; apparent?: Declaration } {
  const ids = kindIds(base.manifest, kind);
  const text = mutation.deleted.map((d) => d.text).join("\n");
  const id = ids.find((i) => named(i).test(text)) ?? ids[0] ?? "(none)";
  const proofs = new Set((base.manifest?.pins ?? []).flatMap((p) => (p.proofs ?? []).map((x) => x.file)));
  const apparent = ids.length ? candidatesFor(cwd, id, inputs, proofs, command)[0] : undefined;
  const clause = apparent ? `the declaration appears to be ${apparent.path}:${apparent.line}` : "no line of the provider's inputs outside its proofs names it";
  return { why: `ineffective: removed ${mutation.where}, provider still emits ${id}; ${clause}`, id, ...(apparent ? { apparent } : {}) };
}

/** The [adopt.mutations.missing_KIND] text that keeps a confirmed mutation: a locator when the text is first found on that line, else the line. */
export function mutationHint(cwd: string, kind: Kind, d: Declaration, opts: { json?: boolean; stricter?: string } = {}): string {
  const lines = readFileSync(join(cwd, d.path), "utf8").split("\n");
  const t = d.text.trim();
  const unique = t !== "" && lines.findIndex((l) => l.includes(t)) === d.line - 1;
  const str = (x: string) => (x.includes("'") ? JSON.stringify(x) : `'${x}'`);
  const where = unique ? `locator = ${str(t)}` : `line = ${d.line}`;
  return `[adopt.mutations.missing_${kind}]\ndeclared = { file = ${JSON.stringify(d.path)}, ${where}${opts.json ? ", json = true" : ""} }${opts.stricter !== undefined ? `\nstricter = ${JSON.stringify(opts.stricter)}` : ""}`;
}

/** What one worktree needs before any case: added at HEAD, [adopt] link and setup, and a census made when the repository has none yet. */
function bootstrap(root: string, config: HaystackConfig, census: string | undefined, wt: string, hs: (...a: string[]) => unknown, t0: number): { ok: boolean; problem?: string[]; setupMs: number; censusMs: number; restore: () => void } {
  const added = Bun.spawnSync(["git", "worktree", "add", "--detach", "-q", wt, "HEAD"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (added.exitCode !== 0) throw new Error(`could not add a worktree: ${added.stderr.toString().trim()}`);
  const prepared = prepareWorktree(root, wt, { link: config.adopt?.link, setup: config.adopt?.setup });
  const setupMs = Math.floor(performance.now() - t0);
  let censusMs = 0;
  // The census, and the linked paths: a symlink is untracked unless .gitignore matches it as a file, and git clean would remove it.
  const keep = [...(census ? [census] : []), ...(config.adopt?.link ?? []).map((l) => l.replace(/\/+$/, ""))].flatMap((e) => ["-e", e]);
  const restore = () => void (gitOk(wt, "checkout", "--", "."), gitOk(wt, "clean", "-fdq", ...keep));
  if (!prepared.ok) return { ok: false, problem: prepared.problem!, setupMs, censusMs, restore };
  // A census not yet committed is made here, in the worktree: the harness needs one; the repository's is untouched.
  if (census && !existsSync(join(wt, census))) {
    const tc = performance.now();
    hs("verify");
    hs("ratchets", "--update");
    censusMs = Math.floor(performance.now() - tc);
  }
  return { ok: true, setupMs, censusMs, restore };
}

/** The default mutation for a kind, from what the provider says about where its identities are written. */
function defaultMutation(cwd: string, kind: Kind, m: Manifest | undefined): string | undefined {
  // NS-535: where the identity is declared, when the provider says; else today's fallbacks.
  const list: { id: string; declared?: Declared }[] = kind === "item" ? (m?.items ?? []) : kind === "pin" ? (m?.pins ?? []) : (m?.capabilities ?? []);
  for (const x of list) if (x.declared && deleteLine(cwd, x.declared.file, x.declared.line)) return `deleted ${x.declared.file}:${x.declared.line}, where the ${kind} is declared (${kind} ${x.id})`;
  if (kind === "item") {
    const it = (m?.items ?? []).find((i) => i.file && i.line);
    if (it && deleteLine(cwd, it.file!, it.line!)) return `deleted ${it.file}:${it.line} (item ${it.id})`;
  }
  if (kind === "pin")
    for (const p of m?.pins ?? []) {
      const proof = p.proofs?.[0];
      if (!proof || !existsSync(join(cwd, proof.file))) continue;
      const lines = readFileSync(join(cwd, proof.file), "utf8").split("\n");
      const at = lines.findIndex((l) => l.includes(proof.test));
      if (at >= 0 && deleteLine(cwd, proof.file, at + 1)) return `deleted ${proof.file}:${at + 1}, the line naming "${proof.test}" (pin ${p.id})`;
    }
  return undefined;
}

/**
 * NS-354: hs verify and the native gate over the same cases, in a throwaway linked worktree at HEAD, so every
 * mutation is undone by removing the worktree whatever happens. A case agrees when both gates give the same exit
 * disposition and, when they fail, both name what vanished. Kept in <git-dir>/haystack/adopt.ndjson.
 */
export async function adoptParity(root: string, config: HaystackConfig, opts: { self?: string[] } = {}): Promise<ParityRun> {
  const name = config.adopt?.provider ?? Object.keys(config.provider ?? {}).find((n) => config.provider![n]!.command);
  const provider = name ? config.provider?.[name] : undefined;
  if (!name || !provider?.command) throw new Error("no provider to compare: hs adopt provider --command CMD, or [adopt] provider = NAME");
  const oracle = config.adopt?.oracle;
  const revision = (gitText(root, "rev-parse", "HEAD") ?? "");
  const wt = mkdtempSync(join(tmpdir(), "hs-adopt-parity-"));
  const cases: ParityCase[] = [];
  const t0 = performance.now();
  let setupMs = 0;
  let censusMs = 0;
  const providerMs: number[] = [];
  const hs = (...a: string[]) => run([...(opts.self ?? selfArgv()), "--root", wt, ...a], wt);
  const census = provider.census;
  // The run, recorded. `failures` (NS-476): the unchanged case did not pass on both sides, so every case but it is "not judged".
  const sum = (xs: (number | undefined)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
  const timings = () => ({ setup_ms: setupMs, census_ms: censusMs, provider_ms: sum(providerMs), provider_runs: providerMs.length, hs_ms: sum(cases.map((c) => c.hs?.ms)), oracle_ms: sum(cases.map((c) => c.oracle?.ms)), total_ms: Math.round(performance.now() - t0) });
  const prov = (cwd: string, command: string) => {
    const r = provided(cwd, command);
    providerMs.push(r.ms);
    return r;
  };
  const finishRun = (failures?: BaselineFailure[]): ParityRun => {
    if (failures) {
      const first = cases.find((c) => c.case === "unchanged");
      cases.length = 0;
      for (const label of CASES)
        cases.push(label === "unchanged"
          ? { ...(first ?? { kind: "source" as const, removed: [] }), case: label, verdict: "baseline fails", why: `the unchanged case does not pass on both sides (${failures.map((f) => f.side).join(", ")}): parity is not established` }
          : { case: label, kind: "source", removed: [], verdict: "not judged", why: "the unchanged case does not pass on both sides, so nothing can be told from a change" });
    }
    const completeness = completenessOf(cases);
    const v = toolVersion();
    const out: ParityRun = { schema: 1, at: new Date().toISOString(), revision, tool: `${v.version}@${v.revision}`, provider: name, ...(oracle ? { oracle } : {}), cases, disagreements: cases.filter((c) => c.verdict === "disagree").length, timings: timings(), completeness, agreement: !cases.some((c) => c.verdict === "disagree"), ...(failures || completeness.not_run.length ? { established: false } : { established: true }), ...(failures ? { baseline: { failures, next: baselineNext(root, config, failures) } } : {}) };
    if (!isPure()) {
      const path = localState(root, "adopt.ndjson");
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${JSON.stringify(out)}\n`);
    }
    return out;
  };
  try {
    const boot = bootstrap(root, config, census, wt, hs, t0);
    setupMs = boot.setupMs;
    censusMs = boot.censusMs;
    if (!boot.ok) return finishRun([{ side: "worktree setup", what: "the worktree could not be prepared", lines: boot.problem! }]);
    const wtState = (gitText(wt, "rev-parse", "--absolute-git-dir") ?? "");
    const restore = boot.restore;
    const base = prov(wt, provider.command);
    const gates = (removed: string[]) => ({
      hs: disposition(hs("verify", "--json"), removed, true),
      ...(oracle ? { oracle: disposition(run(["sh", "-c", oracle], wt), removed) } : {}),
    });
    const judge = (c: Omit<ParityCase, "verdict" | "why">, expectFail: boolean | undefined): ParityCase => {
      const { hs: h, oracle: o } = c;
      if (!h) return { ...c, verdict: "not run", why: "hs did not run" };
      if (c.kind !== "source") {
        // Only hs reads the provider: it must fail closed (or hold, for state cases); the oracle is not affected.
        const ok = expectFail === undefined || h.fails === expectFail;
        return { ...c, verdict: ok ? "agree" : "disagree", why: ok ? (h.fails ? `hs fails closed (${h.families?.join(", ") || `exit ${h.exit}`})` : "hs holds") : h.fails ? "hs failed where it should hold" : "hs passed where it should fail closed" };
      }
      if (!o) return { ...c, verdict: "not run", why: "no oracle: set [adopt] oracle to the native gate" };
      if (h.fails && !o.fails && c.removed.length) return { ...c, verdict: "stricter", why: `hs catches what the native gate misses: hs fails after ${c.removed.join(", ")} vanished, the native gate passes` };
      if (h.fails !== o.fails) return { ...c, verdict: "disagree", why: `hs ${h.fails ? "fails" : "passes"}, the native gate ${o.fails ? "fails" : "passes"}` };
      if (h.fails && c.removed.length) {
        const missH = c.removed.filter((id) => !h.names.includes(id));
        const missO = c.removed.filter((id) => !o.names.includes(id));
        if (missH.length || missO.length) return { ...c, verdict: "disagree", why: `both fail, but ${missH.length ? `hs does not name ${missH.join(", ")}` : ""}${missH.length && missO.length ? " and " : ""}${missO.length ? `the native gate does not name ${missO.join(", ")}` : ""}` };
        return { ...c, verdict: "agree", why: `both fail and name ${c.removed.join(", ")}; hs as ${h.families?.join(", ") || "a failure"} (wording may differ)` };
      }
      return { ...c, verdict: "agree", why: h.fails ? "both fail" : "both pass" };
    };

    // Unchanged, cold and warm.
    const unchanged = judge({ case: "unchanged", kind: "source", removed: [], ...gates([]) }, false);
    cases.push(unchanged);
    // NS-476: parity is a comparison of two gates that both work. When the unchanged case does not pass on both
    // sides, a mutation that "agrees" only shows both fail for the same unrelated reason: judge nothing.
    const broken = [
      ...(unchanged.hs?.fails ? [{ side: "hs" as const, what: "hs verify", exit: unchanged.hs.exit, lines: unchanged.hs.tail ?? [] }] : []),
      ...(unchanged.oracle?.fails ? [{ side: "native gate" as const, what: oracle!, exit: unchanged.oracle.exit, lines: unchanged.oracle.tail ?? [] }] : []),
      ...(unchanged.hs?.fails && (base.exit !== 0 || !base.manifest) ? [{ side: "provider" as const, what: provider.command, exit: base.exit, lines: tail(base.stderr).length ? tail(base.stderr) : [base.exit === 0 ? "it printed no manifest on stdout" : `exited ${base.exit} with no output on stderr`] }] : []),
    ];
    if (broken.length) return finishRun(broken);
    rmSync(join(wtState, "haystack"), { recursive: true, force: true });
    cases.push(judge({ case: "cold", kind: "state", removed: [], hs: disposition(hs("verify", "--json"), [], true) }, unchanged.oracle?.fails ?? false));
    cases.push(judge({ case: "warm", kind: "state", removed: [], hs: disposition(hs("verify", "--json"), [], true) }, unchanged.oracle?.fails ?? false));

    // A missing item, pin and capability: the repository's own declared edit, or hs's default from file and line.
    for (const kind of ["item", "pin", "capability"] as const) {
      const label = `missing ${kind}`;
      const spec = specOf(config, kind);
      let how: string | undefined;
      let failed: string | undefined;
      if (typeof spec === "string") {
        const r = run(["sh", "-c", spec], wt);
        how = r.exit === 0 ? spec : undefined;
        failed = `the mutation failed: ${spec}`;
      } else if (spec?.declared || givenSpec(base.manifest, kind)) {
        // NS-580: a declaration, not a command: one line of one file, by number or by the text it holds. NS-629: the provider's, when the repository gave none.
        const fromProvider = !spec?.declared;
        const given = spec?.declared ?? givenSpec(base.manifest, kind)!;
        const d = resolveDeclared(wt, given, fromProvider ? "provider" : "configured");
        const gone = "decl" in d ? removeDeclaration(wt, d.decl, given.json === true) : undefined;
        if ("decl" in d && gone) how = `deleted ${gone.span}, where the ${kind} is declared${fromProvider ? " (provider)" : ""}${gone.json ? " (the whole JSON object holding it)" : ""}${given.locator !== undefined ? ` (the first line with ${JSON.stringify(given.locator)})` : ""}: ${d.decl.text.trim()}`;
        else failed = `the declared mutation could not be applied: ${"why" in d ? d.why : given.json ? "no JSON object holds that line" : "the line could not be removed"}`;
      } else how = defaultMutation(wt, kind, base.manifest);
      if (!how) {
        cases.push({ case: label, kind: "source", removed: [], verdict: "not run", why: failed ?? `no way to remove a ${kind}: hs adopt mutations check finds one, or add [adopt.mutations] missing_${kind} = "…" (a command run in a throwaway worktree)` });
        restore();
        continue;
      }
      const after = prov(wt, provider.command);
      const removed = [...base.ids].filter((id) => !after.ids.has(id)).sort();
      if (!removed.length) {
        // NS-580: the mutation ran and changed nothing the provider says: not "not run", and where the declaration appears to be.
        const changed = changedLines(wt);
        restore();
        cases.push({ case: label, kind: "source", removed, verdict: "ineffective", why: `${ineffectiveWhy(wt, kind, base, provider.inputs, provider.command, changed).why} (mutation: ${how})` });
        continue;
      }
      let judged = judge({ case: label, kind: "source", removed, ...gates(removed) }, true);
      // NS-625: hs stricter than the native gate counts only when the repository declared why; it agrees with hs adopt mutations check.
      const reason = stricterOf(spec);
      if (judged.verdict === "stricter")
        judged = reason
          ? { ...judged, counted: true, stricter: reason, why: `stricter, counts (declared: ${reason}): ${judged.why}` }
          : { ...judged, counted: false, why: `stricter, not counted: ${judged.why}; to count it, add to .haystack: ${STRICTER_LINE(kind).replace("\n", " ")}` };
      else if (reason && judged.verdict === "agree" && judged.hs?.fails && judged.oracle?.fails) judged = { ...judged, why: `${judged.why}; the stricter line for missing ${kind} is no longer needed: the native gate fails too` };
      cases.push({ ...judged, why: `${judged.why}; mutation: ${how}` }); // NS-535: say which line went, so the mutation can be read
      restore();
    }

    // What only hs reads: the provider fails, prints malformed JSON, or is cut short. hs must fail closed.
    const haystack = join(wt, ".haystack");
    const config0 = readFileSync(haystack, "utf8");
    // The first command line under [provider.NAME] (a [support.*] table has command lines too).
    const swap = (command: string) => {
      const at = config0.search(new RegExp(`^\\[provider\\.${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`, "m"));
      const rest = config0.slice(at).replace(/^command\s*=.*$/m, `command = ${q(command)}`);
      writeFileSync(haystack, config0.slice(0, at) + rest);
    };
    const original = provider.command;
    for (const [label, command] of [["provider failure", "echo 'the provider broke' >&2; exit 3"], ["malformed output", `echo '{"schema": 1, "revision": '`], ["truncated output", `${original} | head -c 200`]] as const) {
      swap(command);
      cases.push(judge({ case: label, kind: "provider", removed: [], hs: disposition(hs("verify", "--json", "--fresh"), [], true) }, true));
      writeFileSync(haystack, config0);
    }

    // A changed declared input: both still agree, and hs runs the provider again rather than reusing it.
    const glob = provider.inputs?.[0];
    const file = glob ? [...new Bun.Glob(glob).scanSync({ cwd: wt })].sort()[0] : undefined;
    if (!file) cases.push({ case: "changed input", kind: "source", removed: [], verdict: "not run", why: provider.inputs?.length ? "no file matches the first input" : "the provider declares no inputs" });
    else {
      writeFileSync(join(wt, file), `${readFileSync(join(wt, file), "utf8")}\n`);
      cases.push(judge({ case: "changed input", kind: "source", removed: [], ...gates([]) }, unchanged.oracle?.fails ?? false));
      restore();
    }

    cases.push({ case: "linked worktree", kind: "state", removed: [], verdict: unchanged.verdict, why: `every case ran in a linked worktree; unchanged there: ${unchanged.why}` });
    cases.push({ ...judge({ case: "recovery", kind: "source", removed: [], ...gates([]) }, false), case: "recovery" });
  } finally {
    gitOk(root, "worktree", "remove", "--force", wt);
    rmSync(wt, { recursive: true, force: true });
  }
  return finishRun();
}

// ── NS-580: hs adopt mutations check ─────────────────────────────────────────────────────────────────────────────

export interface MutationEntry {
  kind: Kind;
  id: string;
  declaration: Declaration | null;
  mutation: string;
  gone: boolean;
  hs_failed: boolean;
  oracle_failed: boolean;
  /** Both hs verify and the native gate failed. */
  gates_failed: boolean;
  /** gone && gates_failed: it counts toward establishing parity. */
  counts: boolean;
  status: "effective" | "ineffective" | "not run";
  why: string;
  apparent_declaration?: { path: string; line: number; text: string };
  /** The [adopt.mutations.missing_KIND] text that keeps this mutation (empty when there is none to keep). */
  hint: string;
  /** NS-625: hs fails and the native gate passes; it counts only with `stricter = "why"` declared. */
  stricter?: boolean;
}

export interface MutationsReport {
  schema: 1;
  provider: string;
  oracle?: string;
  revision: string;
  mutations: MutationEntry[];
  /** True when every kind counts. */
  confirmed: boolean;
  timings: { setup_ms: number; census_ms: number; provider_ms: number; provider_runs: number; hs_ms: number; oracle_ms: number; total_ms: number };
}

/**
 * NS-580: for each identity kind, in a throwaway worktree and never the checkout, remove where a sample identity is
 * authoritatively declared, confirm the provider stops emitting it, and run hs verify and the native gate. The
 * declaration is the repository's own ([adopt.mutations.missing_KIND] as a command or `declared`), else found by
 * trying the best MAX_TRIES candidate lines of the provider's declared inputs that name the sample, proof files excluded.
 * Each try costs one provider run; hs verify and the native gate run once per kind, on the mutation that worked.
 */
export async function adoptMutationsCheck(root: string, config: HaystackConfig, opts: { self?: string[] } = {}): Promise<MutationsReport> {
  const name = config.adopt?.provider ?? Object.keys(config.provider ?? {}).find((n) => config.provider![n]!.command);
  const provider = name ? config.provider?.[name] : undefined;
  if (!name || !provider?.command) throw new Error("no provider to mutate: hs adopt provider --command CMD, or [adopt] provider = NAME");
  const oracle = config.adopt?.oracle;
  const revision = (gitText(root, "rev-parse", "HEAD") ?? "");
  const wt = mkdtempSync(join(tmpdir(), "hs-adopt-mutations-"));
  const t0 = performance.now();
  const times = { provider: [] as number[], hs: 0, oracle: 0 };
  const hs = (...a: string[]) => run([...(opts.self ?? selfArgv()), "--root", wt, ...a], wt);
  const prov = () => {
    const r = provided(wt, provider.command!);
    times.provider.push(r.ms);
    return r;
  };
  const entries: MutationEntry[] = [];
  let setupMs = 0;
  let censusMs = 0;
  const report = (): MutationsReport => ({
    schema: 1,
    provider: name,
    ...(oracle ? { oracle } : {}),
    revision,
    mutations: entries,
    confirmed: entries.length === 3 && entries.every((e) => e.counts),
    timings: { setup_ms: setupMs, census_ms: censusMs, provider_ms: times.provider.reduce((a, b) => a + b, 0), provider_runs: times.provider.length, hs_ms: times.hs, oracle_ms: times.oracle, total_ms: Math.round(performance.now() - t0) },
  });
  const notRun = (kind: Kind, id: string, why: string): MutationEntry => ({ kind, id, declaration: null, mutation: "none", gone: false, hs_failed: false, oracle_failed: false, gates_failed: false, counts: false, status: "not run", why, hint: "" });
  try {
    const boot = bootstrap(root, config, provider.census, wt, hs, t0);
    setupMs = boot.setupMs;
    censusMs = boot.censusMs;
    const restore = boot.restore;
    const base = boot.ok ? prov() : undefined;
    // NS-627: an item sample is an open one when there is one: a closed row's declaration is history, not a census.
    const sampleOf = (kind: Kind) => (kind === "item" ? base?.manifest?.items?.find((i) => i.state === "open")?.id : undefined) ?? kindIds(base?.manifest, kind)[0] ?? "(none)";
    const stop = !boot.ok ? `the worktree could not be prepared: ${boot.problem!.join(" ")}` : !base?.manifest || base.exit !== 0 ? `the provider does not run in a clean worktree (exit ${base?.exit}); hs adopt parity says why` : undefined;
    if (stop) {
      for (const kind of ["item", "pin", "capability"] as const) entries.push(notRun(kind, sampleOf(kind), stop));
      return report();
    }
    const gates = () => {
      const h = hs("verify", "--json");
      const o = oracle ? run(["sh", "-c", oracle], wt) : undefined;
      times.hs += h.ms;
      times.oracle += o?.ms ?? 0;
      return { hs: h.exit !== 0, oracle: o ? o.exit !== 0 : false };
    };
    // The unchanged tree must pass both gates, or a failure after a mutation shows nothing.
    const clean = gates();
    if (clean.hs || clean.oracle) {
      for (const kind of ["item", "pin", "capability"] as const) entries.push(notRun(kind, sampleOf(kind), `the unchanged tree does not pass ${clean.hs && clean.oracle ? "hs verify or the native gate" : clean.hs ? "hs verify" : "the native gate"}: hs adopt parity says why`));
      return report();
    }
    const proofs = new Set((base!.manifest!.pins ?? []).flatMap((p) => (p.proofs ?? []).map((x) => x.file)));
    for (const kind of ["item", "pin", "capability"] as const) {
      const spec = specOf(config, kind);
      const idsNow = kindIds(base!.manifest, kind);
      /** The mutation was applied: did the provider stop emitting the sample, and do both gates fail? */
      const reason = stricterOf(spec);
      const judge = (id: string, decl: Declaration | null, mutation: string, after: ReturnType<typeof prov>, json = false): MutationEntry | undefined => {
        const removed = [...base!.ids].filter((x) => !after.ids.has(x));
        const gone = after.exit === 0 && !!after.manifest && !after.ids.has(id);
        if (!gone) return undefined;
        const g = gates();
        const gates_failed = g.hs && g.oracle;
        // NS-625: hs fails and the native gate passes is `stricter`: it counts only when the repository declared why.
        const stricter = !!oracle && g.hs && !g.oracle;
        const hint = decl?.source === "provider" ? (stricter && reason === undefined ? STRICTER_LINE(kind) : "") : decl ? mutationHint(root, kind, decl, { json, ...(reason !== undefined ? { stricter: reason } : stricter ? { stricter: "why hs holds this census and the native gate does not" } : {}) }) : "";
        const says = `the provider no longer emits ${removed.filter((x) => idsNow.includes(x)).join(", ") || id}; hs verify ${g.hs ? "fails" : "passes"}, ${oracle ? `the native gate ${g.oracle ? "fails" : "passes"}` : "no [adopt] oracle to run"}`;
        const counts = gates_failed || (stricter && reason !== undefined);
        const why = gates_failed ? `${says}: counts toward establishment${reason !== undefined ? `; the stricter line for ${kind} is no longer needed: the native gate fails too` : ""}`
          : stricter ? (reason !== undefined ? `${says}: stricter, counts (declared: ${reason})` : `${says}: stricter, not counted: hs holds this census and the native gate does not; to count it, add the stricter line below`)
          : `${says}: does not count (both gates must fail)`;
        return { kind, id, declaration: decl, mutation, gone, hs_failed: g.hs, oracle_failed: g.oracle, gates_failed, counts, status: "effective", why, hint, ...(stricter ? { stricter: true } : {}) };
      };
      const given = typeof spec === "string" || spec?.declared ? undefined : givenSpec(base!.manifest, kind, sampleOf(kind));
      const declaredSpec = typeof spec === "string" ? undefined : (spec?.declared ?? given);
      if (typeof spec === "string" || declaredSpec) {
        let mutation: string;
        let json = false;
        let decl: Declaration | null = null;
        if (typeof spec === "string") {
          const r = run(["sh", "-c", spec], wt);
          if (r.exit !== 0) {
            entries.push(notRun(kind, sampleOf(kind), `the mutation failed: ${spec}`));
            restore();
            continue;
          }
          const c = changedLines(wt);
          mutation = `ran [adopt.mutations] missing_${kind}: removed ${c.where}`;
          const d = c.deleted[0];
          if (d) decl = { path: d.path, line: d.line, text: d.text, source: "configured" };
        } else {
          const d = resolveDeclared(wt, declaredSpec!, given ? "provider" : "configured");
          if (!("decl" in d)) {
            entries.push(notRun(kind, sampleOf(kind), `the declared mutation could not be applied: ${d.why}`));
            continue;
          }
          const gone = removeDeclaration(wt, d.decl, declaredSpec!.json === true);
          if (!gone) {
            entries.push(notRun(kind, sampleOf(kind), `the declared mutation could not be applied: ${declaredSpec!.json ? "no JSON object holds that line" : "the line could not be removed"}`));
            restore();
            continue;
          }
          decl = d.decl;
          json = gone.json;
          mutation = `deleted ${gone.span}${gone.json ? " (the whole JSON object holding it)" : ""}: ${d.decl.text.trim()}`;
        }
        const changed = changedLines(wt);
        const after = prov();
        const text = changed.deleted.map((x) => x.text).join("\n") || decl?.text || "";
        const goneIds = idsNow.filter((x) => !after.ids.has(x));
        const id = goneIds.find((x) => named(x).test(text)) ?? goneIds[0] ?? idsNow.find((x) => named(x).test(text)) ?? sampleOf(kind);
        const done = judge(id, typeof spec === "string" ? null : decl, mutation, after, json);
        if (typeof spec === "string" && done && decl) done.declaration = decl;
        if (done) {
          restore();
          entries.push(done);
          continue;
        }
        restore();
        if (after.exit !== 0 || !after.manifest) {
          entries.push(notRun(kind, id, `${mutation}: the provider failed after it (exit ${after.exit})`));
          continue;
        }
        const inf = ineffectiveWhy(wt, kind, base!, provider.inputs, provider.command, changed);
        entries.push({ ...notRun(kind, inf.id, inf.why), status: "ineffective", mutation, hint: inf.apparent ? mutationHint(wt, kind, inf.apparent) : "", ...(inf.apparent ? { apparent_declaration: { path: inf.apparent.path, line: inf.apparent.line, text: inf.apparent.text } } : {}) });
        continue;
      }
      // Nothing declared: look. The sample is the first identity of the kind; its candidate lines, best first.
      const id = sampleOf(kind);
      const all = idsNow.length ? candidatesFor(wt, id, provider.inputs, proofs, provider.command) : [];
      const tries = all.slice(0, MAX_TRIES);
      let found: MutationEntry | undefined;
      for (const decl of tries) {
        const gone = removeDeclaration(wt, decl, "auto") ?? { span: `${decl.path}:${decl.line}`, json: false };
        const after = prov();
        found = judge(id, decl, `deleted ${gone.span}${gone.json ? " (the whole JSON object holding it)" : ""}: ${decl.text.trim()}`, after, gone.json);
        restore();
        if (found) break;
      }
      entries.push(found ?? notRun(kind, id, !idsNow.length ? `the provider gives no ${kind}` : !all.length ? `no line of the provider's inputs outside its proofs names ${id}: declare it in [adopt.mutations.missing_${kind}]` : `${tries.length} of ${all.length} candidate line${all.length === 1 ? "" : "s"} naming ${id} tried (${tries.map((d) => `${d.path}:${d.line}`).join(", ")}); the provider still emits it after each: declare the line in [adopt.mutations.missing_${kind}]`));
    }
    return report();
  } finally {
    gitOk(root, "worktree", "remove", "--force", wt);
    rmSync(wt, { recursive: true, force: true });
  }
}

export function renderMutations(r: MutationsReport): string {
  const out = [`ADOPT MUTATIONS  ${r.provider}${r.oracle ? ` against ${r.oracle}` : ""}  at ${r.revision.slice(0, 7)}`, ""];
  for (const m of r.mutations) {
    const mark = m.counts ? "✓" : m.status === "ineffective" ? "?" : "✗";
    out.push(`${mark} ${m.kind.padEnd(11)} ${m.id.padEnd(10)} ${m.status === "effective" ? (m.counts ? "effective" : "effective, does not count") : m.status}`);
    if (m.declaration) out.push(`    declared at   ${m.declaration.path}:${m.declaration.line} (${m.declaration.source})  ${m.declaration.text.trim()}`);
    if (m.status !== "not run" || m.mutation !== "none") out.push(`    mutation      ${m.mutation}`);
    out.push(`    ${m.status === "effective" ? "result       " : "why          "} ${m.why}`);
  }
  const t = r.timings;
  out.push("", `  time: ${secs(t.total_ms)} in all: setup ${secs(t.setup_ms)}${t.census_ms ? ` (census ${secs(t.census_ms)})` : ""}  ·  provider (${t.provider_runs} run${t.provider_runs === 1 ? "" : "s"}) ${secs(t.provider_ms)}  ·  hs verify ${secs(t.hs_ms)}${r.oracle ? `  ·  native gate ${secs(t.oracle_ms)}` : ""}`);
  const keep = r.mutations.filter((m) => m.counts && m.hint);
  const stricter = r.mutations.filter((m) => m.stricter && !m.counts && m.hint);
  if (keep.length) out.push("", `${keep.length} of 3 kinds confirmed. Add ${keep.length === 3 ? "these" : "the confirmed ones"} to .haystack and hs adopt parity runs missing ${keep.map((m) => m.kind).join(", ")} from them:`, "", keep.map((m) => m.hint).join("\n\n"));
  else out.push("", "No kind is confirmed yet: none counts toward establishing parity.");
  if (stricter.length) out.push("", `${stricter.map((m) => m.kind).join(", ")}: stricter, not counted. hs fails and the native gate passes, so hs holds a census the native gate does not; if that is intended, say so and it counts:`, "", stricter.map((m) => m.hint).join("\n\n"));
  return out.join("\n");
}

/** NS-476: what to do about a baseline that fails. */
function baselineNext(root: string, config: HaystackConfig, failures: BaselineFailure[]): string[] {
  const all = failures.flatMap((f) => f.lines).join("\n");
  const next: string[] = [];
  if (failures.some((f) => f.side === "worktree setup")) next.push("fix [adopt] link / setup in .haystack: the worktree is prepared with them before any case");
  else if (MISSING_DEPENDENCY.test(all)) {
    const { link, setup } = config.adopt ?? {};
    const path = missingPath(all);
    const why = path ? missingPathHint(root, path, config.adopt) : undefined;
    if (why) next.push(why);
    else if (setup) next.push("a dependency is missing in the throwaway worktree even after [adopt] setup: make setup install it");
    else if (link?.includes("node_modules")) next.push('node_modules is linked but the dependency is still missing: link the directory that holds it too (e.g. link = ["node_modules", "packages/x/node_modules"]), or declare [adopt] setup = "…"');
    else if (existsSync(join(root, "node_modules"))) next.push('a dependency is missing in the throwaway worktree, which has no node_modules: add [adopt] link = ["node_modules"], or [adopt] setup = "bun install --frozen-lockfile"');
    else next.push('a dependency is missing in the throwaway worktree: declare [adopt] setup = "…" (the command that installs it)');
  } else next.push("make the unchanged case pass on both sides first: run each failing command in a clean checkout at this revision (git worktree add --detach DIR HEAD) and fix what it says; [adopt] link / setup prepare the worktree if it only lacks git-ignored files");
  next.push("then run hs adopt parity again: until the unchanged case passes on both sides, nothing is judged");
  return next;
}

export function parityRuns(root: string): ParityRun[] {
  const path = localState(root, "adopt.ndjson");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l) as ParityRun];
    } catch {
      return [];
    }
  });
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** NS-538: where a parity run's time went, one line each: repository bootstrap apart from the provider and the gates. */
export function timingLines(r: ParityRun): string[] {
  const t = r.timings;
  if (!t) return [];
  return [
    `  time: ${secs(t.total_ms)} in all`,
    `    setup (worktree, [adopt] link and setup)  ${secs(t.setup_ms)}${t.census_ms ? `  ·  census made in the worktree  ${secs(t.census_ms)}` : ""}`,
    `    provider (${t.provider_runs} run${t.provider_runs === 1 ? "" : "s"})  ${secs(t.provider_ms)}  ·  hs verify  ${secs(t.hs_ms)}${r.oracle ? `  ·  native gate  ${secs(t.oracle_ms)}` : ""}`,
  ];
}

export function renderParity(r: ParityRun): string {
  const mark = { agree: "✓", stricter: "+", disagree: "✗", "not run": "?", ineffective: "?", "not judged": "-", "baseline fails": "✗" } as const;
  const out = [`ADOPT PARITY  ${r.provider}${r.oracle ? ` against ${r.oracle}` : ""}  at ${r.revision.slice(0, 7)}`, ""];
  // NS-534: completeness leads when the matrix did not all run (a failing baseline says its own, below).
  const comp = r.completeness ?? completenessOf(r.cases);
  if (comp.not_run.length && !r.baseline) {
    const named = comp.not_run.map((n) => { const c = r.cases.find((x) => x.case === n); return c?.why ? `${n} (${c.why})` : n; });
    out.push(`? ${comp.run} of ${comp.required} required cases ran; not run: ${named.join("; ")}`, "");
  }
  for (const c of r.cases) {
    const gates = [c.hs ? `hs ${c.hs.fails ? "fails" : "passes"}` : "", c.oracle ? `native ${c.oracle.fails ? "fails" : "passes"}` : ""].filter(Boolean).join(", ");
    out.push(`  ${mark[c.verdict]} ${c.case.padEnd(20)} ${gates.padEnd(30)} ${c.why}`);
  }
  if (r.established === false && r.baseline) {
    out.push(...timingLines(r), "✗ parity not established: the unchanged case does not pass on both sides, so no case was judged", "");
    for (const f of r.baseline?.failures ?? []) out.push(`  ${f.side}${f.exit !== undefined ? ` (exit ${f.exit})` : ""}: ${f.what}`, ...(f.lines.length ? f.lines.map((l) => `    ${l}`) : ["    (it printed nothing)"]));
    out.push("", "Next:", ...(r.baseline?.next ?? []).map((n) => `  - ${n}`));
    return out.join("\n");
  }
  const notRun = r.cases.filter((c) => c.verdict === "not run" || c.verdict === "ineffective" || (c.verdict === "stricter" && c.counted === false));
  const stricter = r.cases.filter((c) => c.verdict === "stricter" && c.counted !== false);
  const ran = r.cases.length - notRun.length;
  const unrun = notRun.some((c) => c.why.includes("[adopt.mutations]")) ? " (no [adopt.mutations])" : notRun.some((c) => c.why.startsWith("no oracle")) ? " (no [adopt] oracle)" : "";
  out.push("", ...timingLines(r), ...(r.timings ? [""] : []));
  if (r.disagreements) out.push(`✗ ${r.disagreements} disagreement${r.disagreements === 1 ? "" : "s"}: each is a reason not to promote yet`);
  else if (notRun.length) out.push(`? ${notRun.length} of ${r.cases.length} cases not run${unrun}: parity is incomplete; ${ran} that ran show no disagreement`);
  else out.push("✓ no disagreement");
  if (stricter.length) out.push(`+ hs catches what the native gate misses (${stricter.map((c) => c.case).join(", ")}): hs is stricter there, which does not block promotion`);
  return out.join("\n");
}

// ── NS-357: the promotion patch ─────────────────────────────────────────────────────────────────────────────────

export const RECEIPT = ".haystack-adoption.json";

/** What a promotion reads of shadow's readiness (shadow.ts, which reads this file). */
export interface Promotable {
  disposition: string;
  blockers: string[];
  days: number;
  observed: string[];
  disagreements: unknown[];
  cases: { case: string; agreed: boolean }[];
  unheld?: string;
}

export interface Promotion {
  ready: boolean;
  disposition: string;
  files: PlannedFile[];
  notes: string[];
}

/**
 * Once readiness holds, the change that makes hs verify the first CI gate: a verify workflow pinned to this hs,
 * the informational job kept for an overlap or retired, and a receipt of the evidence. It never touches a census.
 * Refused, with the reasons, while any blocker remains.
 */
export function planPromotion(root: string, r: Promotable, opts: { keepOracle?: boolean } = {}): Promotion {
  if (r.blockers.length) return { ready: false, disposition: r.disposition, files: [], notes: r.blockers };
  const files: PlannedFile[] = [];
  const add = (path: string, why: string, text: string, action?: PlannedFile["action"]) => files.push({ path, why, text, action: action ?? (existsSync(join(root, path)) ? "keep" : "write") });
  add(".github/workflows/haystack.yml", "hs verify first, pinned to this hs, on every pull request and push to the trunk; then mark the job required in branch protection (a person's step)", workflow("hs", pinnable(), manager(root) ?? null, undefined, trunkName(root)));
  if (existsSync(join(root, WORKFLOW)))
    opts.keepOracle
      ? add(WORKFLOW, "kept: the native gate stays beside hs for the overlap you chose; remove it when that ends", "", "keep")
      : add(WORKFLOW, "retired: hs verify is now the gate; the native gate keeps running wherever the repository already runs it", "", "remove");
  const t = toolVersion();
  const receipt = {
    schema: 1,
    promoted: dayOf(),
    hs: `${t.version} (${t.revision})`,
    window: { days: r.days, revisions: r.observed.length, disagreements: r.disagreements.length },
    acceptance: r.cases.map((c) => ({ case: c.case, agreed: c.agreed })),
    oracle: opts.keepOracle ? "kept for an overlap" : "retired from hs's job",
  };
  add(RECEIPT, "the adoption receipt: the window, the evidence and the hs that promoted it", `${JSON.stringify(receipt, null, 2)}\n`);
  return { ready: true, disposition: r.disposition, files, notes: [...(r.unheld ? [`run hs ratchets --update and commit the census with this change: it does not hold ${r.unheld}, and hs verify passes when one of them is lost`] : []), "the census is not touched: promotion never widens or updates it", "making the job required is a branch-protection setting: hs does not change it"] };
}

export function renderPromotion(p: Promotion, applied = false): string {
  if (!p.ready) return [`✗ ${p.disposition}`, ...p.notes.slice(1).map((n) => `  - ${n}`), "", "Nothing proposed: hs shadow report --gate-readiness says what remains."].join("\n");
  const out = [`PROMOTE  ${p.disposition}`, ""];
  for (const f of p.files) out.push(`  ${applied ? { write: "wrote ", keep: "kept  ", remove: "removed" }[f.action] : f.action.padEnd(6)} ${f.path}`, `          ${f.why}`);
  out.push("", ...p.notes.map((n) => `  · ${n}`), "", applied ? "Review the change and commit it." : "dry run: --apply makes this change (no commit).");
  return out.join("\n");
}
