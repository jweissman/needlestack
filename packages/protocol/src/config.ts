import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export type Permission =
  | "repository:read"
  | "repository:write"
  | "network:github"
  | (string & {});

/**
 * NS-360: what a support task does to the world, in words finer than a permission. Declared beside the task's command
 * (`effects = [...]`); never a copy of it. A grant covers an effect only by the mapping in capabilities.ts.
 */
export const EFFECTS = ["repo:read", "worktree:write", "history:write", "remote:read", "remote:write", "external:write", "delegate"] as const;


/**
 * NS-299: a command is an argv array (spawned directly, no shell) or a string. A string with no shell syntax is split on
 * whitespace and run as argv too; a string with shell syntax runs through `sh -c`, which a table declares with `shell = true`.
 */
export type Command = string[] | string;

/** Pipes, redirects, `&&`, `;`, `$`, backticks, globs, quotes, escapes, grouping, comments, and a leading VAR=value. */
const SHELL_SYNTAX = /[|&;<>()$`*?[\]{}!"'\\~#\n\r]|^\s*[A-Za-z_][A-Za-z0-9_]*=/;

/** Words only a shell understands, so a plain string that starts with one is a shell command (`exit 3`). */
const SHELL_BUILTINS = new Set(["exit", "cd", "export", "set", "unset", "source", ".", ":", "exec", "eval", "alias", "wait", "read", "ulimit", "umask", "trap", "return", "shift", "true", "false"]);

export type CommandForm = { form: "argv"; argv: string[]; how: "array" | "plain string" } | { form: "shell"; command: string; declared: boolean };

/** How a command runs: argv with no shell, or `sh -c` (declared with `shell = true`, or not yet declared). */
export function commandForm(command: Command, shell?: boolean): CommandForm {
  if (Array.isArray(command)) return { form: "argv", argv: command, how: "array" };
  if (!SHELL_SYNTAX.test(command)) {
    const argv = command.trim().split(/\s+/).filter(Boolean);
    if (argv.length && !SHELL_BUILTINS.has(argv[0]!)) return { form: "argv", argv, how: "plain string" };
  }
  return { form: "shell", command, declared: shell === true };
}

/** A command as one line of text: for display, digests and receipts. */
export const commandText = (command: Command): string => (Array.isArray(command) ? command.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : JSON.stringify(w))).join(" ") : command);

/** The words a person reads for how a command runs (hs explain). */
export function commandWay(command: Command, shell?: boolean): string {
  const f = commandForm(command, shell);
  return f.form === "argv" ? "argv, no shell" : f.declared ? "shell (shell = true)" : "shell (undeclared; lint warns)";
}

/**
 * What else a kept result depends on, beside the content of its declared files (NS-298). hs keeps nothing for a check
 * that declares neither files nor `cache_ttl`: it will not guess what a check depends on.
 */
export interface CacheRule {
  /** Names of environment variables the command reads: another value is another result. Only a digest is ever kept. */
  cache_env?: string[];
  /** How long a result may be reused ("30s", "10m", "12h", "7d"), for one that asks the world outside the repository. */
  cache_ttl?: string;
}

export interface SupportTask extends CacheRule {
  description?: string;
  /** NS-328: set only on a task hs discovered in the support directory (never read from .haystack): its repository-relative path. */
  script?: string;
  command: Command;
  /** true: the command is a shell pipeline, declared so (NS-299). Without it, shell syntax still runs through the shell and lint warns. */
  shell?: boolean;
  permissions?: Permission[];
  /**
   * What `hs init` proposed for `permissions` (NS-359). While `permissions` still equals it, the permissions are
   * inferred, not authored; a person who changes `permissions` has authored them. `["unknown"]` is reached by no grant.
   */
  permissions_inferred?: Permission[];
  /** Why init proposed them: what it saw. */
  permissions_why?: string;
  /**
   * NS-360: the effects the task declares (see EFFECTS). Absent means undeclared, not "none": permissions keep their
   * meaning, and a task with effects is refused by any grant that does not cover every one of them.
   */
  effects?: string[];
  /** What `hs init` proposed for `effects`; while `effects` equals it they are inferred, not authored. */
  effects_inferred?: string[];
  /** Why init proposed them: what it saw in the task text. */
  effects_why?: string;
  /** Declared inputs, name → description. Passed as HAYSTACK_INPUT_<NAME>. */
  inputs?: Record<string, string>;
  /**
   * NS-441: globs of the files this task reads. With them, a gate's `repo:NAME` reuses a passing result while the digest
   * (the content of every file they match, the command, the hs version) is unchanged. A failed, unknown or refused result,
   * or any run under --fresh, is never reused. (Not `inputs`: those are parameters.)
   */
  cache_inputs?: string[];
  /** NS-542: true: running the task first takes one of the machine's slots ([machine]), so heavy runs queue instead of piling on. Not in CI or with --pure. */
  heavy?: boolean;
  /** NS-656: for a task that runs a whole test suite: the support task that runs the files it is given ("$@"). A landing gives a failed file one run alone. */
  alone?: string;
  /** NS-841: "junit": the task writes a JUnit report of the tests it runs to the file named in $HAYSTACK_REPORT, which hs check reads for the pinned specs. Kept with a pass that cache_inputs keeps (NS-883). */
  report?: string;
  /** Seconds before the command's whole process group is killed (default 1200). Also on pins, measures and ratchets. */
  timeout?: number;
}

/** The publish steps `[land] publish` may name (NS-490). Never a command: each is a step hs knows. */
export const PUBLISH_STEPS = ["push"] as const;

/** The command of a `make: COMMAND` rule (NS-681): the file is generated, and COMMAND writes it. */
export const madeBy = (rule: string): string | undefined => /^make:\s*(\S[\s\S]*)$/.exec(rule)?.[1];

/** What is wrong with a [land.merge] rule, if anything. */
export function mergeRuleFault(pattern: string, rule: unknown): string | undefined {
  if (!pattern || /\s|^[!#"]/.test(pattern)) return `"${pattern}": a path pattern as in .gitattributes, without blanks`;
  if (typeof rule !== "string" || !(["union", "lane", "trunk"].includes(rule) || madeBy(rule) || (rule.includes("%A") && rule.includes("%B")))) return `"${pattern}" = ${JSON.stringify(rule)}: it is "union", "lane", "trunk", "make: COMMAND" for a file COMMAND writes, or a command given %O %A %B`;
  return undefined;
}

/** Why a [land] publish/tidy value is refused, or undefined when it is fine. */
export function landPublishProblem(land: HaystackConfig["land"]): string | undefined {
  const p: unknown = land?.publish;
  if (p !== undefined && !(typeof p === "string" && (PUBLISH_STEPS as readonly string[]).includes(p)))
    return `[land] publish = ${JSON.stringify(p)} is not a step hs knows; the only value is "push" (git push to the trunk's upstream). It is never a command.`;
  if (p === "push" && land?.queue_support)
    return "[land] queue_support owns publication; remove publish when using an external landing task";
  for (const k of ["ci_poll", "ci_timeout", "reverts_days"] as const) {
    const v: unknown = land?.[k];
    if (v !== undefined && !(typeof v === "number" && Number.isFinite(v) && v >= 0)) return `[land] ${k} = ${JSON.stringify(v)} must be a number of seconds`;
  }
  const t: unknown = land?.tidy;
  if (t !== undefined && typeof t !== "boolean") return `[land] tidy = ${JSON.stringify(t)} must be true or false`;
  return undefined;
}

export interface Provider extends CacheRule {
  description?: string;
  /** Prints a schema-1 pin manifest (NS-270). */
  command?: string;
  /** Answers a register change with whole files, or a refusal (NS-274); named by [register] adapter. */
  patch?: string;
  /** Runs the tests of one file that the manifest lists: hs adds the file, and it prints JUnit XML (NS-1154). */
  run?: string;
  inputs?: string[];
  timeout?: number;
  /**
   * A census file of the IDs the provider gave, `{ "items": [...], "pins": [...] }` (NS-316): an ID that disappears
   * fails verify and is named; new IDs are a notice until `hs ratchets --update` adds them. Removing an ID is a
   * person's edit to this file, never an update's.
   */
  census?: string;
  /**
   * A named capability (NS-333): asked, with HAYSTACK_REQUEST `{ schema: 1, op: "tighten", ratchets: [{ name, to, held, file, line }] }`,
   * to answer with whole files that hold the better numeric ratchets. hs reads it back and refuses a loosening.
   */
  tighten?: string;
}

export interface Pin extends CacheRule {
  description?: string;
  command: Command;
  shell?: boolean;
  /** Globs the result depends on; with them the result is cached by content. */
  inputs?: string[];
  timeout?: number;
}

/** A number worth watching over time, with no direction imposed (unlike a ratchet). */
export interface Measure extends CacheRule {
  description?: string;
  /** Prints the reading; the last number on stdout is the value. */
  command: Command;
  shell?: boolean;
  unit?: string;
  inputs?: string[];
  timeout?: number;
  /** true: hs readiness shows it beside what hs counts itself (NS-795). It changes no share. */
  show?: boolean;
  /** When what it reads was made: "FILE#KEY", a time in a JSON file (a key inside another as a.b). Kept with each reading. */
  observed?: string;
  /** How old that may be ("36h", "7d") before the reading is called stale. */
  stale_after?: string;
}

export interface Ratchet extends CacheRule {
  description?: string;
  /** Prints the current reading; the last number on stdout is the measurement (with a source: JSON in its shape). */
  command?: Command;
  shell?: boolean;
  /**
   * Instead of a command (NS-450): read the number from a support task's output, as `repo:test`. Within one gate run
   * the task runs at most once, whether a requirement or this ratchet asks first; the output is stdout and stderr.
   */
  from?: string;
  /** With `from`: a regular expression with one capture group; the last match in the output is the reading. */
  pattern?: string;
  /**
   * With `from` (NS-615): more patterns, each with one capture group; the last match of each (0 when none) is added to the
   * reading. A count of declared tests is `pattern` for passes plus `plus` for skips, so a test that skips on one machine
   * and runs on another reads the same on both.
   */
  plus?: string[];
  /** A JSON file of held numbers the repository already keeps, read as it is: each number a held value (NS-209). */
  source?: string;
  /** Per-path directions for a source (`{ throughput = "nondecreasing" }`); the rest follow `compare`. */
  directions?: Record<string, string>;
  /** A fraction a reading may drift the wrong way and still hold (a source's noisy numbers). */
  slack?: number;
  /** JSON file holding `{ "value": n }`, relative to the repository root. */
  baseline?: string;
  compare?: "nonincreasing" | "nondecreasing" | (string & {});
  inputs?: string[];
  timeout?: number;
}

export interface RegisterConfig {
  /** Raw intake for `haystack note` (default: docs/notes.md where there is one, else a log under git's own directory). */
  intake?: string;
  /** Markdown files whose tables are the register. Authoritative; never a second store. */
  sources?: string[];
  /**
   * The repository's words for the four states (open, active, held, closed), e.g. `{ closed = ["fixed", "wontfix"] }`;
   * the first word is the one Haystack writes. Common words are known without saying. A plain list is the older form.
   */
  states?: string[] | Record<string, string[]>;
  kinds?: string[];
  /** Where `register add` writes each kind (NS-573), `{ defect = "doc/bugs.md" }`: a file named in `sources`. Not used with an adapter. */
  homes?: Record<string, string>;
  /** A provider whose patch command files register changes by the repository's own rules (NS-274). */
  adapter?: string;
  /** Id prefixes that may share a table (`["OR", "PG"]`): a consolidated history table is not a typo. */
  prefixes?: string[];
  /**
   * A census file of the IDs written in Markdown, `{ "items": [...], "capabilities": [...], "pins": [...] }` (NS-391):
   * the register's items, the atlas's capabilities and its pins (`CAPABILITY/claim-slug` or the pin's own id).
   * An ID that disappears fails verify by name until a person removes it from the file; `hs ratchets --update` adds new ones.
   */
  census?: string;
  /**
   * The first sprint (`"S-4"`) from which closing an item as delivered must say what shows it and what was left (NS-953): `Shown-by:` and
   * `Left:` in the commit that closes it, or `hs set ID --state closed --shown … --left …`. Absent, nothing is asked for.
   */
  closes_say?: string;
}

export interface AtlasConfig {
  /** A Markdown feature map: ## aspects, ### sections, deeper headings, and `- \`capability\` title` lines. */
  source?: string;
  /**
   * Register names that match no capability, and where they belong: a node's key or path ("I.B"), or a capability.
   * `{ travel = "I.A", "page-ui" = "page.render" }`. Explicit, never guessed from titles (NS-271).
   */
  aliases?: Record<string, string>;
  /** Without an authored atlas: the register kinds that are its leaves (default ["feature"]) (NS-219). */
  kinds?: string[];
}

export interface PunchlistConfig {
  /** Register kinds that count as defects (default: defect, friction). */
  kinds?: string[];
}

/** A named list of requirements (docs/ontology.md); it passes when all of them pass. */
export interface Gate {
  description?: string;
  /** lint, pins, pin:PATTERN, ratchets, ratchet:NAME, measure:NAME OP N, register: RULE, repo:TASK */
  requires: string[];
  /** "collect" (default) runs every requirement; "fail-fast" stops at the first that does not hold, and later ones are not run (blocked by it). */
  mode?: "fail-fast" | "collect";
  /** NS-298: true: every requirement runs, and nothing kept from an earlier run stands in for it, as under --fresh. */
  fresh?: boolean;
}

/** Missions (docs/design/2026-12-09-ways-of-working.md section 1): the main unit of agentic work. Absent, nothing about missions exists. */
export interface MissionsConfig {
  /** The mission register: one Markdown table with the columns id, name, state, started, target, brief (default docs/missions.md). */
  register?: string;
  /** Where briefs live: `<dir>/<N>/<phase>/r<k>/brief.md` (default docs/missions). */
  dir?: string;
  /** The phases a mission id may name, in order (default alpha, beta, gamma). */
  phases?: string[];
  /** NS-572: a brief the repository keeps in a place of its own. It is the active mission, and there is no mission register. */
  brief?: string;
  /** With `brief`: the directory of the owner's asks, one Markdown file each, named `YYYY-MM-DD-….md`. */
  asks?: string;
}

/** An epic (docs/haystack/epics.md): a named selector over the register; an item may be in several. */
export interface EpicConfig {
  about?: string;
  /** The same selector language as `--where` and `[stream.*]`; it cannot use `stream` or `epic`. */
  where: string;
}

/** A standing delta (docs/haystack/initiatives.md): a measure that must move by this much each sprint. */
export interface InitiativeConfig {
  about?: string;
  /** Any [measure.NAME] or [ratchet.NAME]. */
  measure: string;
  /** "-2%" or "-50" (a change down) or "+1" (a change up): relative with %, else absolute. The sign is the required direction. */
  per_sprint: string;
}

/** [sprint.retro] (docs/design/2026-12-10-sprint-retro-and-funnel.md): the questions a retro asks, whether closing needs one, and a repository's own report. */
export interface SprintRetroConfig {
  /** Replaces the five default questions. */
  questions?: string[];
  /** A sprint cannot close without its retro (default true); false turns the check off. */
  required?: boolean;
  /** A sprint closes on a release (NS-475): "required" makes `hs sprint cycle` refuse without a v* tag cut from the sprint whose release run succeeded; "optional" (the default) does not ask. */
  release?: "required" | "optional";
  /** A declared [support.NAME] task whose output is appended under "Also" (run by `hs sprint retro --apply`). */
  support?: string;
}

/** [sprint]: where sprint files live, how long a sprint runs, and its retro. */
export interface SprintConfig {
  dir?: string;
  days?: number;
  /** The funnel (NS-449): work enters a lane, lands and closes only if it is in the running sprint or tagged #hotfix. strict refuses, warn notes on stderr (default), off is silent. */
  scope?: "strict" | "warn" | "off";
  retro?: SprintRetroConfig;
}

/** [plan] (NS-336): an advisory command hs plan feeds the gathered context on stdin and shows the stdout of. It writes nothing and hs never acts on it. */
export interface PlanConfig {
  /** argv, or one line split on spaces (quotes group); never run through a shell. */
  advisor?: string | string[];
  /**
   * NS-531: the repository's own plan for `hs next`: a command that prints JSON `{ slice?, queues?, recent? }` (a supported
   * slice whose live P0/P1 defects come first, active queues with owners, caps and acceptance, recent ids). Run like a provider.
   */
  command?: Command;
  /** Globs whose content is the plan command's cache key: unchanged inputs and revision do not run it again. */
  inputs?: string[];
  /** Seconds the plan command may run. */
  timeout?: number;
  /** NS-571: phrases that make a live defect urgent for `hs next` (matched case-insensitively in its text), beside a live P0 which always is. */
  urgent?: string[];
}

/** [assess] (NS-370): the repository's own test lanes and recorded timings, so hs assess never proposes what policy gives to CI. */
export interface AssessConfig {
  /** A JSON file mapping spec path to seconds, e.g. test/timings.json. */
  timings?: string;
  /** The local ceiling in seconds (default 10): a timed spec above it is deferred. */
  ceiling?: number;
  /** [assess.lanes]: glob to lane name, first match wins. "local" runs here; any other lane is deferred. Unmatched specs are local. */
  lanes?: Record<string, string>;
}

/** [report.NAME] (NS-660): a named question of the warehouse, for `hs facts report NAME`. */
export interface ReportConfig {
  description?: string;
  /** One SELECT over the warehouse's tables; a parameter is `$name`. */
  sql: string;
  /** A value for each parameter the caller may leave out. */
  params?: Record<string, string | number>;
}

export interface HaystackConfig {
  repository?: { profile?: string };
  register?: RegisterConfig;
  /** Missions: ids `m<N>-<phase>-r<k>`, exactly one active, a brief per revision, `hs mission` and `hs gate mission`. */
  missions?: MissionsConfig;
  sprint?: SprintConfig;
  assess?: AssessConfig;
  /** [plan] (NS-336): hs plan's optional advisor. */
  plan?: PlanConfig;
  /** Epics: named selectors over the register, so coverage can be read (hs epics). */
  epic?: Record<string, EpicConfig>;
  /** Initiatives: standing deltas per sprint over a measure or ratchet; a sprint does not close while one is missed. */
  initiative?: Record<string, InitiativeConfig>;
  atlas?: AtlasConfig;
  punchlist?: PunchlistConfig;
  support?: Record<string, SupportTask>;
  /** NS-542: the machine's heavy-run slots, shared by every checkout and lane of this user: `slots` (default 1), `dir` (default ~/.cache/haystack/slots, or $HAYSTACK_SLOTS_DIR). */
  machine?: { slots?: number; dir?: string };
  /** The repository's own words for hs commands: `morning = "stats attention"` (NS-327). The target is hs argv, never a shell line. */
  alias?: Record<string, string>;
  report?: Record<string, ReportConfig>;
  /** NS-680: `numbers`: more JSON files, committed here, whose numbers `hs facts` keeps over time (test timings, say). A ratchet's own files are kept already. */
  facts?: { numbers?: string[]; /** NS-730: globs of the documents a brief can name; without it docs/design and docs/decisions, or every Markdown file where there is neither. */ docs?: string[] };
  /** NS-328: `[support] dir = "…"`, where executable scripts are discovered (default script/). Moved out of `support` on read. */
  supportDir?: string;
  pin?: Record<string, Pin>;
  /** Providers (NS-270, NS-274): a repository's own runner for pins hs cannot read, and its own filing rules. */
  provider?: Record<string, Provider>;
  /**
   * Provider adoption (issue #5): the provider that is the authority, the repository's own gate as a temporary
   * oracle, and how to remove one identity of each kind for hs adopt parity (run in a throwaway worktree).
   */
  adopt?: {
    provider?: string;
    oracle?: string;
    /**
     * missing_KIND: a command, or `declared` (a line, or a locator; `json = true` removes the whole JSON object holding it, NS-628) and
     * `stricter` (NS-625): why hs holds a census the native gate does not, which is what lets such a case count.
     */
    mutations?: Record<string, string | { declared?: { file: string; line?: number; locator?: string; json?: boolean }; stricter?: string }>;
    /**
     * NS-476: what a throwaway worktree needs before any case runs (a fresh worktree has none of the checkout's
     * git-ignored files). `link` symlinks those paths from the main checkout (e.g. ["node_modules"]); `setup` is a
     * declared command run once in each worktree (e.g. "bun install --frozen-lockfile"), after the links. Both are
     * used by hs adopt parity and hs provider check.
     */
    link?: string[];
    setup?: string;
    /** Agreeing revisions readiness needs before promotion (default 5). */
    revisions?: number;
    /** A disagreement a person has explained, by revision (a prefix): listed, no longer a blocker. */
    explained?: Record<string, string>;
  };
  ratchet?: Record<string, Ratchet>;
  measure?: Record<string, Measure>;
  /** The old name for [measure.NAME]; read into `measure` on load. */
  metric?: Record<string, Measure>;
  gate?: Record<string, Gate>;
  /** Other clones on this machine that a note can be left in, `[neighbour.NAME] path = "../name"`: from the main checkout, or in full (NS-910). */
  neighbour?: Record<string, { path: string }>;
  /** Where new lanes live (NS-452). */
  lanes?: {
    /** A folder, relative to the repository root or absolute, `~` expanded. Default: <repo>.lanes next to the repository. */
    root?: string;
    /** NS-563: paths a lane's working copy is made without (a sparse checkout), as `["assets"]`; `hs lane add --full` has them all. */
    without?: string[];
  };
  land?: {
    support?: string;
    trunk?: string;
    clone_under_mb?: number;
    /** How a lane lands on the trunk: rebase-ff (default, linear), squash or merge. */
    strategy?: string;
    /** The gate a batch must pass: [gate.NAME]; "land" defaults to verify plus repo:test. */
    gate?: string;
    /** The most lanes to try at once; the rest are deferred. */
    batch?: number;
    /**
     * NS-557: what the integration worktree needs before the gate's first requirement, as [adopt] link and setup mean it
     * (link: dependency directories only, symlinked from the main checkout; setup: a declared command, run once per
     * worktree, e.g. an install). When neither is set here, [adopt]'s are used.
     */
    link?: string[];
    setup?: string;
    /**
     * NS-561: how two changes to one file are put together, by path pattern (as in .gitattributes; the last that matches wins): "union" keeps both sides'
     * lines, "lane" takes the lane's file, "trunk" the one it lands on, a command merges it, given git's %O %A %B and writing %A, and "make: COMMAND" (NS-681)
     * runs COMMAND once on the stacked batch, before the gate, for a file it generates.
     */
    merge?: Record<string, string>;
    /** A support task appended to the landing gate, e.g. one that pushes the batch and waits for CI. */
    offload?: string;
    /** A support task `hs landing run` reads before each entry (NS-363): exit 0 is green, exit 1 red, anything else unknown. */
    trunk_status?: string;
    /** NS-558: a support task `hs landing run` asks for CI on one sha, given the sha as "$1": exit 0 green, 1 red, 2 still running or not started, anything else unknown. */
    ci_status?: string;
    /** NS-558: seconds between CI checks while waiting; default 15. */
    ci_poll?: number;
    /** NS-558: seconds a CI wait lasts before the run stops (the entry stays resumable); default 1800. */
    ci_timeout?: number;
    /** NS-559: the reverts guard looks back this many days (default 3, as Kyrie's reverts-guard.sh; 0 turns it off): a landing that deletes a file trunk touched in that time is refused unless a person names it. */
    reverts_days?: number;
    /** A support task `hs landing run` lands each entry with, given the ref names as "$@" (default: hs land). */
    queue_support?: string;
    /** NS-490: a named step `hs landing run` takes after each landing. Only "push": git push to the trunk's configured upstream. Anything else is refused. */
    publish?: string;
    /** NS-490: `hs landing run` removes a landed lane (worktree and branch) once it has nothing trunk lacks. */
    tidy?: boolean;
  };
  /** Work streams, each a selector over the register (hs sprint): an item is in the first whose `where` picks it. */
  stream?: Record<string, { about?: string; where?: string }>;
  /** Cold tests (hs help cold): a newcomer's task in a fixture repository, and what counts as done. Reports are kept in cold_dir. */
  cold?: Record<string, { about?: string; fixture?: string; profile?: string; prompt?: string; criteria?: string[]; timeout?: number }>;
  cold_dir?: string;
  /** The limits hs doctor holds, and where its model answers. */
  doctor?: { initiatives?: number; review_days?: number; open_budget?: number; endpoint?: string; model?: string };
  /** Read by nothing since 0.7.0, which has no hs burnzone (NS-1016); a repository that still says it is not refused. */
  burnzone?: { protect?: string[] };
  /** The file that lists specs held out on purpose (default test/quarantine.json). */
  pins?: { quarantine?: string };
  /** NS-541: a queue kept elsewhere that `hs landing` shows beside its own. Read only; nothing hs does writes to it. */
  landing?: { /** What hs news says of the trunk. */ trunk_status?: string; external?: { command?: Command; shell?: boolean; /** seconds; default 30 */ timeout?: number } };
  /** Which register kinds count toward each facet (hs readiness, sprints and plans read them) (defaults: defect/friction, feature/requirement, debt). */
  health?: { defects?: string[]; features?: string[]; debt?: string[] };
  /** Module boundaries: which parts may import which, and cycles; a ratchet over the set of violations (hs boundaries). */
  boundary?: Record<string, { modules: Record<string, string | string[]>; allow?: Record<string, string[]>; files?: string[]; ignore?: string[]; types?: boolean; /** Every file read must be in a module (NS-866). */ complete?: boolean; baseline?: string; language?: string; roots?: string[];
    /** Which register capabilities belong to which module, for placing an item that cites no file (hs domains): `{ haystack = ["register", "atlas"] }`. */
    capabilities?: Record<string, string[]> }>;
}

export async function parseToml<T>(root: string, name: string): Promise<T> {
  const file = Bun.file(`${root}/${name}`);
  if (!(await file.exists())) throw new Error(`no ${name} in ${root}; run 'hs init' to create one`);
  const text = await file.text();
  try {
    return Bun.TOML.parse(text) as T;
  } catch (e) {
    // The parser names no file, and no line that is right: a key given twice is the usual fault, and its lines can be told (NS-1113).
    const said = (e as Error).message.replace(/^TOML Parse error: /, "");
    const key = /^Cannot redefine key '(.+)'$/.exec(said)?.[1];
    const at = key ? text.split("\n").flatMap((l, i) => (new RegExp(`^\\s*${RegExp.escape(key)}\\s*=`).test(l) ? [i + 1] : [])) : [];
    throw new Error(`${name} cannot be read: ${at.length > 1 ? `${key} is given on lines ${at.join(" and ")}; keep one of them` : said}`);
  }
}

/** [metric.NAME] is an accepted alias for [measure.NAME]; a measure of the same name wins. */
export function normalizeHaystackConfig(config: HaystackConfig): HaystackConfig {
  if (config.metric) config.measure = { ...config.metric, ...config.measure };
  delete config.metric;
  // NS-328: `[support] dir = "…"` is a setting, not a task; every reader of config.support then sees tasks only.
  const raw = config.support as Record<string, unknown> | undefined;
  if (raw && "dir" in raw && typeof raw.dir === "string") {
    config.supportDir = raw.dir;
    delete raw.dir;
  }
  return config;
}

/** `text`: the file's own text when the caller has read it, so what is parsed is what the caller names (NS-696). */
export async function readHaystackConfig(root: string, text?: string): Promise<HaystackConfig> {
  return normalizeHaystackConfig(text === undefined ? await parseToml<HaystackConfig>(root, ".haystack") : (Bun.TOML.parse(text) as HaystackConfig));
}

/** The nearest directory at or above `start` holding `marker` (like git finding .git); `start` when there is none. */
export function findRoot(start: string, marker: string): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, marker))) return dir;
    const up = dirname(dir);
    if (up === dir) return resolve(start);
    dir = up;
  }
}
