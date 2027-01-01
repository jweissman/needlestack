// hs provider check (NS-351, issue #5): run a provider the way hs will, and say everything wrong with it before
// anything depends on it. It accepts nothing, writes no census and keeps no result: hs's state is untouched.

import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical, validate, type Fault, type Manifest } from "../../../packages/provider/src/index.ts";
import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { shell } from "./shell.ts";
import { hsRuns } from "./test-ends.ts";
import { MISSING_DEPENDENCY, prepareWorktree, tail, type Prepared, type WorktreeSetup } from "./worktree.ts";
// NS-557: these live in the core layer (worktree.ts) so landing can prepare its worktree; re-exported for their old importers.
export { MISSING_DEPENDENCY, prepareWorktree, tail, type Prepared, type WorktreeSetup };
import { normalize } from "./register-parse.ts";
import { providerRows } from "./register.ts";
import { gitOk, gitRaw, gitText } from "./git.ts";

export const CHECK_SCHEMA = 1;

/** One rule's verdict. `unknown` when it could not be judged (an earlier failure, or nothing to judge). */
export interface Check {
  rule: string;
  verdict: "holds" | "fails" | "unknown";
  detail: string[];
  /** The identities a failure concerns. */
  ids?: string[];
}

export interface ProviderCheck {
  schema: typeof CHECK_SCHEMA;
  command: string;
  revision: string;
  /**
   * NS-538: where the time went. `setup_ms` is the throwaway worktree and [adopt] link / setup (repository bootstrap,
   * 0 with --no-worktree); `runs` below are the provider command alone; `total_ms` is the whole check.
   */
  timings: { setup_ms: number; provider_ms: number; total_ms: number };
  runs: { where: "here" | "worktree"; ms: number; exit: number; bytes: number; timedOut?: boolean }[];
  counts?: { items: number; pins: number; capabilities: number; tests?: number };
  checks: Check[];
  outcome: "holds" | "fails";
  /** The smallest next step. */
  next: string;
}

/** The order rules are reported in, and what each means in a provider's terms. */
export const RULES: Record<string, string> = {
  process: "the command exits 0 within its timeout",
  stdout: "stdout is exactly one JSON manifest: diagnostics go to stderr",
  schema: "schema is 1",
  revision: "the manifest names the commit the repository is at",
  lists: "it gives items, pins or capabilities as lists",
  ids: "every item, pin and capability has a non-empty id, listed once",
  summary: "the summary's counts and set digests match the lists",
  references: "every capability an item or pin names is in the capabilities list",
  items: "every item has what and state, and a date (if any) is YYYY-MM-DD",
  proofs: "every pin says whether it holds and names a file and a test",
  deterministic: "two runs over the same repository give the same manifest",
  order: "lists come in a stable order (hs sorts them either way)",
  worktree: "it gives the same manifest from a linked worktree",
  inputs: "each file of the repository it reads is one of its declared inputs",
  tests: "each test it lists has a file that is there and a name, once",
  run: "its run reports each test it lists of a file, and no other; of a file that is not there it reports nothing",
};

interface Run {
  ms: number;
  exit: number;
  stdout: string;
  stderr: string[];
  timedOut?: string;
}

async function runOnce(command: string, cwd: string, timeout: number): Promise<Run> {
  const t = performance.now();
  const r = await shell(command, cwd, {}, undefined, undefined, timeout);
  return { ms: Math.floor(performance.now() - t), exit: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? [], timedOut: r.timedOut };
}

/** stdout read strictly: one JSON value, with nothing before or after it but whitespace. */
export function readStdout(stdout: string): { value?: unknown; problem?: string } {
  const text = stdout.trim();
  if (!text) return { problem: "printed nothing on stdout" };
  try {
    return { value: JSON.parse(text) };
  } catch {
    // Distinguish contamination (a manifest with other output around it) from truncation or malformed JSON.
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const value = JSON.parse(text.slice(start, end + 1));
        const around = [text.slice(0, start).trim(), text.slice(end + 1).trim()].filter(Boolean).join(" … ");
        return { value, problem: `printed other output around the manifest on stdout: "${around.slice(0, 80)}"` };
      } catch {}
    }
    return { problem: `stdout is not valid JSON (${text.length} bytes; truncated or malformed): ends "${text.slice(-40)}"` };
  }
}



/**
 * The file a "not found" line names, when it is a path and not a package: Bun's `Module not found "x.ts"`, Node's
 * `Cannot find module './x.json'`. A bare name without an extension is a package (undefined).
 */
export function missingPath(output: string): string | undefined {
  const m = /Module not found\s+["']([^"']+)["']|Cannot find module\s+["']([^"']+)["']/i.exec(output);
  const spec = m?.[1] ?? m?.[2];
  if (!spec) return undefined;
  return /^\.{1,2}\//.test(spec) || spec.startsWith("/") || /\.\w+$/.test(spec) ? spec : undefined;
}

const lines = (root: string, ...args: string[]) => (gitRaw(root, ...args) ?? "").split("\n").filter(Boolean);

/**
 * Why a path is missing from a worktree: not committed (the worktree is made from HEAD), or git-ignored and so
 * generated (a worktree has none of those). Undefined when neither: the caller falls back to the package advice.
 */
export function missingPathHint(root: string, spec: string, s?: WorktreeSetup): string | undefined {
  // The importing file is unknown, so match the specifier's tail (its ../ and ./ stripped) against the checkout's paths.
  const tail = spec.replace(/^(\.{1,2}\/)+/, "").replace(/^\/+/, "").replace(root.replace(/\/+$/, "") + "/", "");
  if (!tail) return undefined;
  const hits = (list: string[]) => list.find((c) => c === tail || c.endsWith(`/${tail}`) || (c.endsWith("/") && (tail.startsWith(c) || `${tail}/`.includes(`/${c}`))));
  const untracked = hits(lines(root, "ls-files", "--others", "--exclude-standard"));
  if (untracked) return `${untracked} is not committed, so the worktree does not have it: commit it, or run provider check --no-worktree`;
  const ignored = hits(lines(root, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory")) ?? (gitOk(root, "check-ignore", "-q", tail) ? tail : undefined);
  if (!ignored) return undefined;
  const linked = (s?.link ?? []).map((l) => l.replace(/\/+$/, ""));
  if (linked.some((l) => ignored === l || ignored.startsWith(`${l}/`) || tail.startsWith(`${l}/`))) return undefined;
  if (s?.setup) return `${tail} is generated (git-ignored) and [adopt] setup did not make it: make setup generate it`;
  let post: unknown;
  try {
    post = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts?.postinstall;
  } catch {}
  const command = typeof post === "string" && post.trim() ? post.trim() : undefined;
  return `${tail} is generated (git-ignored), so the worktree does not have it: declare [adopt] setup = ${JSON.stringify(command ?? "<the repo's postinstall or bootstrap command>")}${command ? " (package.json's postinstall)" : ""}`;
}

/** What to do when a worktree lacks a dependency the checkout has. `output` is what failed: a missing path is told from a missing package. */
export function missingHint(root: string, s?: WorktreeSetup, output = ""): string {
  const path = missingPath(output);
  const why = path ? missingPathHint(root, path, s) : undefined;
  if (why) return why;
  if (s?.setup) return "a dependency is missing in the worktree even after [adopt] setup: make setup install it";
  if (s?.link?.includes("node_modules")) return "node_modules is linked but the dependency is still missing: link the directory that holds it too (e.g. packages/x/node_modules), or declare [adopt] setup";
  return existsSync(join(root, "node_modules")) ? 'a dependency is missing in the worktree: add [adopt] link = ["node_modules"], or a setup command (e.g. setup = "bun install --frozen-lockfile")' : 'a dependency is missing in the worktree: declare [adopt] setup (e.g. setup = "bun install --frozen-lockfile")';
}

const head = (root: string) => gitText(root, "rev-parse", "HEAD") ?? "";

/**
 * Checks a provider command in `root`: twice here, once from a temporary linked worktree at HEAD (removed after).
 * `worktree: false` skips the third run.
 */
export async function checkProvider(root: string, command: string, opts: { timeout?: number; worktree?: boolean; name?: string; adopt?: WorktreeSetup; register?: RegisterConfig; inputs?: string[]; run?: string } = {}): Promise<ProviderCheck> {
  const timeout = opts.timeout ?? 600;
  const revision = head(root);
  const t0 = performance.now();
  let setupMs = 0;
  const checks: Check[] = [];
  const put = (rule: string, verdict: Check["verdict"], detail: string[] = [], ids?: string[]) => checks.push({ rule, verdict, detail, ...(ids?.length ? { ids: [...new Set(ids)] } : {}) });
  const runs: ProviderCheck["runs"] = [];

  const first = await runOnce(command, root, timeout);
  runs.push({ where: "here", ms: first.ms, exit: first.exit, bytes: first.stdout.length, ...(first.timedOut ? { timedOut: true } : {}) });
  if (first.timedOut || first.exit !== 0) {
    put("process", "fails", [first.timedOut ? `${first.timedOut}` : `exited ${first.exit}`, ...first.stderr.slice(-3)]);
    return finish(command, revision, runs, checks, undefined, opts.name, () => setupMs, t0);
  }
  put("process", "holds");

  const read = readStdout(first.stdout);
  put("stdout", read.problem ? "fails" : "holds", read.problem ? [read.problem] : []);
  if (read.value === undefined) return finish(command, revision, runs, checks, undefined, opts.name, () => setupMs, t0);

  // The manifest's own rules, shared with every provider (packages/provider).
  const faults = validate(read.value, { revision, root });
  for (const rule of ["schema", "revision", "lists", "ids", "summary", "references", "declared", "items", "proofs"]) {
    const mine = faults.filter((f: Fault) => f.rule === rule || (rule === "lists" && f.rule === "json"));
    const messages = mine.map((f) => f.message);
    // The state vocabulary is judged by the function hs verify uses (normalize), so this fails first, with the same line.
    if (rule === "items") messages.push(...(await stateFaults(read.value, opts.register, opts.name ?? "provider")));
    put(rule, messages.length ? "fails" : "holds", messages, mine.flatMap((f) => (f.id ? [f.id] : [])));
  }
  const m = read.value as Partial<Manifest>;
  if (m.tests !== undefined) await testsChecked(root, m.tests, faults, opts.run, timeout, put);
  const counts = { items: m.items?.length ?? 0, pins: m.pins?.length ?? 0, capabilities: m.capabilities?.length ?? 0, ...(Array.isArray(m.tests) ? { tests: m.tests.length } : {}) };

  // Determinism: the same repository, run again, gives the same manifest (order aside).
  const second = await runOnce(command, root, timeout);
  runs.push({ where: "here", ms: second.ms, exit: second.exit, bytes: second.stdout.length, ...(second.timedOut ? { timedOut: true } : {}) });
  const again = readStdout(second.stdout).value as Manifest | undefined;
  if (second.exit !== 0 || second.timedOut || again === undefined) put("deterministic", "fails", [`the second run ${second.timedOut ?? (second.exit !== 0 ? `exited ${second.exit}` : "printed no manifest")}`]);
  else {
    const same = canonical(m as Manifest) === canonical(again);
    put("deterministic", same ? "holds" : "fails", same ? [] : [differs(m as Manifest, again)], same ? [] : changedIds(m as Manifest, again));
    const sameOrder = JSON.stringify(read.value) === JSON.stringify(again);
    put("order", same && !sameOrder ? "unknown" : "holds", same && !sameOrder ? ["lists came in a different order on the second run; hs sorts by ID, so this is harmless, but emit(manifest(…)) keeps them sorted"] : []);
  }

  // hs runs it again when an input changes, so a file it reads and does not declare can leave an old answer standing (NS-1051).
  if (opts.inputs) put("inputs", ...(await undeclared(root, command, opts.inputs, timeout)));

  // A linked worktree: the command must not assume the main checkout's paths or state.
  if (opts.worktree === false) put("worktree", "unknown", ["skipped (--no-worktree)"]);
  else {
    const tw = performance.now();
    const dir = mkdtempSync(join(tmpdir(), "hs-provider-worktree-"));
    const add = Bun.spawnSync(["git", "worktree", "add", "--detach", "-q", dir, "HEAD"], { cwd: root, stdout: "pipe", stderr: "pipe" });
    try {
      if (add.exitCode !== 0) put("worktree", "unknown", [`could not add a worktree: ${add.stderr.toString().trim()}`]);
      else {
        const prepared = prepareWorktree(root, dir, opts.adopt);
        setupMs = Math.floor(performance.now() - tw);
        if (!prepared.ok) {
          put("worktree", "fails", ["the worktree could not be prepared", ...prepared.problem!]);
          return finish(command, revision, runs, checks, counts, opts.name, () => setupMs, t0);
        }
        const there = await runOnce(command, dir, timeout);
        runs.push({ where: "worktree", ms: there.ms, exit: there.exit, bytes: there.stdout.length, ...(there.timedOut ? { timedOut: true } : {}) });
        const value = readStdout(there.stdout).value as Manifest | undefined;
        const dirty = gitText(root, "status", "--porcelain", "--untracked-files=no");
        if (there.exit !== 0 || there.timedOut || value === undefined) put("worktree", "fails", [`from a linked worktree it ${there.timedOut ?? (there.exit !== 0 ? `exited ${there.exit}` : "printed no manifest")}`, ...there.stderr.slice(-2), ...(MISSING_DEPENDENCY.test(there.stderr.join("\n")) ? [missingHint(root, opts.adopt, there.stderr.join("\n"))] : [])]);
        else if (canonical(value) !== canonical(m as Manifest)) put("worktree", dirty ? "unknown" : "fails", [dirty ? "differs from here, but this checkout has uncommitted changes the worktree does not: commit or stash, then check again" : differs(m as Manifest, value)], dirty ? [] : changedIds(m as Manifest, value));
        else put("worktree", "holds");
      }
    } finally {
      gitOk(root, "worktree", "remove", "--force", dir);
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return finish(command, revision, runs, checks, counts, opts.name, () => setupMs, t0);
}

/** The tests it lists, and its `run` tried on them (NS-1154). */
async function testsChecked(root: string, tests: NonNullable<Manifest["tests"]>, faults: Fault[], run: string | undefined, timeout: number, put: (rule: string, verdict: Check["verdict"], detail?: string[]) => unknown) {
  const ours = [...new Set((Array.isArray(tests) ? tests : []).map((t) => String(t?.file)))].filter(hsRuns);
  const wrong = [...faults.filter((f) => f.rule === "tests").map((f) => f.message), ...ours.map((f) => `hs reads and runs ${f} itself, so no provider lists its tests`)];
  put("tests", wrong.length ? "fails" : "holds", wrong);
  if (!wrong.length) put("run", ...(await tried(root, tests, run, timeout)));
}

/** Its `run` on the first file it lists that has a test switched on, and on one that is not there. */
async function tried(root: string, tests: NonNullable<Manifest["tests"]>, run: string | undefined, timeout: number): Promise<[Check["verdict"], string[]]> {
  if (!run) return ["fails", ["it lists tests, and nothing runs them: give [provider.NAME] run, or --runner here"]];
  const { outsideOf, runOutside } = await import("./outside-tests.ts");
  const files = outsideOf([{ provider: "it", tests }], { provider: { it: { run, timeout } } });
  const first = [...files].find(([, f]) => [...f.tests.values()].some((t) => !t.disabled));
  if (!first) return ["unknown", ["it lists no test that is switched on, so its run was not tried"]];
  const ran = await runOutside(root, first[0], first[1]);
  if (ran.problem !== undefined) return ["fails", [ran.problem]];
  if (ran.strays.length) return ["fails", [`${first[0]}: its report names ${ran.strays.slice(0, 3).join(", ")}, which the list has not`]];
  const nowhere = `no-such-folder/${first[0].split("/").at(-1)}`;
  const none = await runOutside(root, nowhere, { run, timeout, tests: new Map() });
  return none.problem === undefined ? ["fails", [`it reported tests of ${nowhere}, which is not there`]] : ["holds", []];
}

/**
 * The files it read that no input covers. Whether one changes what it says is not known (it may be a cache), so none is called a fault. A tracked file
 * moves the revision when it is committed; one that git ignores never moves anything, so those come first. What a package reads of its own is left out.
 */
async function undeclared(root: string, command: string, inputs: string[], timeout: number): Promise<[Check["verdict"], string[]]> {
  const read = await (await import("./proofs.ts")).readsOf(root, (env) => shell(command, root, env, undefined, undefined, timeout));
  if (!read) return ["unknown", ["what it reads could not be recorded: only a bun program can be followed"]];
  const globs = inputs.map((g) => new Bun.Glob(g));
  const base = `${realpathSync(root)}/`;
  const missed = read.map((p) => (p.startsWith(base) ? p.slice(base.length) : p.startsWith(`${root}/`) ? p.slice(root.length + 1) : ""))
    .filter((p) => p && !/^\.git\/|(^|\/)node_modules\/(?!\.cache\/)/.test(p) && !globs.some((g) => g.match(p)))
    // bun asks for these by itself as it starts, whatever it runs (NS-1056).
    .filter((p) => !/^\.env(\.\w+)*$/.test(p) || existsSync(join(root, p)));
  if (!missed.length) return ["holds", []];
  const tracked = new Set(lines(root, "ls-files", "--", ...missed));
  const seen = missed.filter((p) => tracked.has(p));
  // One that is not there now may be written later; what it only tried on the way to another file is not ignored by git, and is left out.
  const ignored = new Set(lines(root, "check-ignore", "--", ...missed));
  const hidden = missed.filter((p) => !tracked.has(p) && (ignored.has(p) || existsSync(join(root, p))));
  if (!seen.length && !hidden.length) return ["holds", []];
  return ["unknown", [
    ...hidden.map((p) => `reads ${p}${existsSync(join(root, p)) ? "" : " (not there now)"}, which git does not track and inputs do not name: when it changes, the old answer stands`),
    ...(seen.length ? [`reads ${seen.slice(0, 3).join(", ")}${seen.length > 3 ? ` and ${seen.length - 3} more tracked files` : ""}, which inputs do not name: an edit is not seen before it is committed`] : []),
  ]];
}

/** Unknown-state findings for a manifest's items, exactly as the register reads them (grouped by state). */
async function stateFaults(value: unknown, register: RegisterConfig | undefined, name: string): Promise<string[]> {
  const items = (value as { items?: unknown })?.items;
  if (!Array.isArray(items)) return [];
  const usable = items.filter((i) => i && typeof i.id === "string" && typeof i.what === "string" && typeof i.state === "string");
  const rows = (await providerRows("", `provider:${name}`, { [name]: usable })) ?? [];
  return normalize(rows, register ?? {}).faults.filter((f) => /unknown state/.test(f));
}

function changedIds(a: Manifest, b: Manifest): string[] {
  const out: string[] = [];
  for (const k of ["items", "pins", "capabilities"] as const) {
    const left = new Map((a[k] ?? []).map((x) => [x.id, JSON.stringify(x)]));
    const right = new Map((b[k] ?? []).map((x) => [x.id, JSON.stringify(x)]));
    for (const id of new Set([...left.keys(), ...right.keys()])) if (left.get(id) !== right.get(id)) out.push(id);
  }
  return out.slice(0, 20);
}

function differs(a: Manifest, b: Manifest): string {
  const ids = changedIds(a, b);
  if (ids.length) return `${ids.length === 20 ? "20 or more" : ids.length} identities differ between runs: ${ids.slice(0, 5).join(", ")}`;
  return a.revision !== b.revision ? `the revision differs: ${a.revision} ≠ ${b.revision}` : "the summary or another field differs between runs";
}

function finish(command: string, revision: string, runs: ProviderCheck["runs"], checks: Check[], counts: ProviderCheck["counts"] | undefined, name: string | undefined, setup: () => number, t0: number): ProviderCheck {
  const failed = checks.filter((c) => c.verdict === "fails");
  const order = Object.keys(RULES);
  checks.sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule));
  const next = failed.length
    ? nextStep(failed[0]!)
    : name
      ? "hs verify (runs it, judges, accepts the first snapshot), then hs ratchets --update (writes the census)"
      : `declare it in .haystack ([provider.NAME] command = ${JSON.stringify(command)}), then hs verify and hs ratchets --update`;
  // The parts are cut to whole milliseconds, not rounded, so their sum never passes the total (NS-717).
  const timings = { setup_ms: setup(), provider_ms: runs.reduce((a, r) => a + r.ms, 0), total_ms: Math.round(performance.now() - t0) };
  return { schema: CHECK_SCHEMA, command, revision, timings, runs, ...(counts ? { counts } : {}), checks, outcome: failed.length ? "fails" : "holds", next };
}

/** The smallest corrective action for the first failure. */
function nextStep(c: Check): string {
  const at = c.ids?.length ? ` (${c.ids.slice(0, 3).join(", ")})` : "";
  return (
    {
      process: "run the command by hand and make it exit 0; its stderr is above",
      stdout: "print only the manifest on stdout (emit from packages/provider), and diagnostics on stderr (note)",
      schema: 'set "schema": 1',
      revision: "use revision() from packages/provider: the manifest must name the commit HEAD is at",
      lists: "give items, pins or capabilities as JSON lists",
      ids: `give each identity one authored, non-empty id${at}`,
      summary: "build the summary with manifest(…) or summarize(…) from packages/provider rather than by hand",
      references: `name only capabilities the manifest lists, or list them${at}`,
      items: c.detail.some((d) => /unknown state/.test(d))
        ? `say what each state means: ${/\[register\] states = \{[^}]*\}/.exec(c.detail.find((d) => /unknown state/.test(d))!)?.[0] ?? "[register] states = { closed = [...] } in .haystack"}`
        : `give each item what and state, and dates as YYYY-MM-DD${at}`,
      proofs: `give each pin holds (true or false) and at least one proof with a file and a test${at}`,
      deterministic: `make the output depend only on the repository: no times, random order or environment${at}`,
      order: "sort the lists by id (manifest(…) does)",
      tests: "list each test once, by a file that is there and its name",
      run: "make run print JUnit XML for the one file it is given, with the names as the list has them",
      worktree: c.ids?.length ? `read paths relative to the repository root it runs in, not the main checkout${at}` : "make it run from a fresh linked worktree (its stderr is above): it may need a file the worktree does not have",
    }[c.rule] ?? "fix the first failure above"
  );
}

export function renderCheck(r: ProviderCheck): string {
  const mark = { holds: "✓", fails: "✗", unknown: "?" } as const;
  const lines = [`PROVIDER CHECK  ${r.command}  at ${r.revision.slice(0, 7)}${r.counts ? ` · ${r.counts.items} items · ${r.counts.pins} pins · ${r.counts.capabilities} capabilities${r.counts.tests === undefined ? "" : ` · ${r.counts.tests} tests`}` : ""}`, ""];
  for (const c of r.checks) {
    lines.push(`  ${mark[c.verdict]} ${c.rule.padEnd(14)} ${RULES[c.rule] ?? ""}`);
    for (const d of c.detail.slice(0, 5)) lines.push(`      ${d}`);
    if (c.detail.length > 5) lines.push(`      … ${c.detail.length - 5} more`);
  }
  const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  lines.push("", `  time: ${secs(r.timings.total_ms)} in all`, `    setup (worktree, [adopt] link and setup)  ${r.timings.setup_ms ? secs(r.timings.setup_ms) : "none"}`, `    provider (${r.runs.length} run${r.runs.length === 1 ? "" : "s"})  ${secs(r.timings.provider_ms)}: ${r.runs.map((x) => `${x.where} ${secs(x.ms)}`).join(" · ")}`, "", `${r.outcome === "holds" ? "✓ the provider is ready" : "✗ not ready"}. Next: ${r.next}`);
  return lines.join("\n");
}
