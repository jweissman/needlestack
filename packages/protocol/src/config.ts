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
export type Effect = (typeof EFFECTS)[number];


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

export interface SupportTask {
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
  /** Seconds before the command's whole process group is killed (default 1200). Also on pins, measures and ratchets. */
  timeout?: number;
}

/** The publish steps `[land] publish` may name (NS-490). Never a command: each is a step hs knows. */
export const PUBLISH_STEPS = ["push"] as const;

/** Why a [land] publish/tidy value is refused, or undefined when it is fine. */
export function landPublishProblem(land: HaystackConfig["land"]): string | undefined {
  const p: unknown = land?.publish;
  if (p !== undefined && !(typeof p === "string" && (PUBLISH_STEPS as readonly string[]).includes(p)))
    return `[land] publish = ${JSON.stringify(p)} is not a step hs knows; the only value is "push" (git push to the trunk's upstream). It is never a command.`;
  if (p === "push" && land?.queue_support)
    return "[land] queue_support owns publication; remove publish when using an external landing task";
  for (const k of ["ci_poll", "ci_timeout"] as const) {
    const v: unknown = land?.[k];
    if (v !== undefined && !(typeof v === "number" && Number.isFinite(v) && v >= 0)) return `[land] ${k} = ${JSON.stringify(v)} must be a number of seconds`;
  }
  const t: unknown = land?.tidy;
  if (t !== undefined && typeof t !== "boolean") return `[land] tidy = ${JSON.stringify(t)} must be true or false`;
  return undefined;
}

export interface Provider {
  description?: string;
  /** Prints a schema-1 pin manifest (NS-270). */
  command?: string;
  /** Answers a register change with whole files, or a refusal (NS-274); named by [register] adapter. */
  patch?: string;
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

export interface Pin {
  description?: string;
  command: Command;
  shell?: boolean;
  /** Globs the result depends on; with them the result is cached by content. */
  inputs?: string[];
  timeout?: number;
}

/** A number worth watching over time, with no direction imposed (unlike a ratchet). */
export interface Measure {
  description?: string;
  /** Prints the reading; the last number on stdout is the value. */
  command: Command;
  shell?: boolean;
  unit?: string;
  inputs?: string[];
  timeout?: number;
}

export interface Ratchet {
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
  /** Raw intake for `haystack note` (default docs/notes.md). */
  intake?: string;
  /** Markdown files whose tables are the register. Authoritative; never a second store. */
  sources?: string[];
  /**
   * The repository's words for the four states (open, active, held, closed), e.g. `{ closed = ["fixed", "wontfix"] }`;
   * the first word is the one Haystack writes. Common words are known without saying. A plain list is the older form.
   */
  states?: string[] | Record<string, string[]>;
  kinds?: string[];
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
}

/**
 * A coding agent Haystack may start for a queued agent job. The command is an
 * argv (never a shell string); the job's goal reaches the agent on stdin as
 * data. Placeholders: {workspace}, {mcp_config}, {mcp_url}, {job}. The job's
 * MCP token is in the agent's environment as NEEDLE_MCP_TOKEN.
 */
export interface AgentProfile {
  description?: string;
  command: string[];
  format?: "claude-stream-json" | "codex-json" | "text";
  /** Capabilities run in the workspace after the agent finishes; the patch is only offered with their receipts. */
  gates?: string[];
  timeout?: number;
  permissions?: Permission[];
  /** What the agent's needle MCP server may do (default: read,message). */
  grant?: string[];
  /**
   * argv that resumes the agent's session ({session} plus the command's placeholders); the nudge arrives on stdin.
   * When the agent stops with no diff or no test, the actor resumes it with what is missing, up to `nudges` times (default 2).
   */
  resume?: string[];
  nudges?: number;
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
}

/** Missions (docs/design/2026-12-09-ways-of-working.md section 1): the main unit of agentic work. Absent, nothing about missions exists. */
export interface MissionsConfig {
  /** The mission register: one Markdown table with the columns id, name, state, started, target, brief (default docs/missions.md). */
  register?: string;
  /** Where briefs live: `<dir>/<N>/<phase>/r<k>/brief.md` (default docs/missions). */
  dir?: string;
  /** The phases a mission id may name, in order (default alpha, beta, gamma). */
  phases?: string[];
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

export interface HaystackConfig {
  repository?: { profile?: string };
  /** hs work: who tries an item, in order. Cheap first; the next rung only when the one before is stuck. */
  work?: {
    /** Agent profiles, cheapest first, e.g. ["local", "claude"]. */
    ladder?: string[];
    /** Attempts per rung, the first included (default 2). */
    attempts?: number;
    /** Measured agent cost in USD past which work waits for a person (default 5). */
    budget_usd?: number;
    /** Measured agent cost per local day across hs work runs; past it, work waits for a person (default 5). */
    daily_usd?: number;
  };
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
    mutations?: Record<string, string | { declared?: { file: string; line?: number; locator?: string } }>;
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
  /** Where new lanes live (NS-452). */
  lanes?: {
    /** A folder, relative to the repository root or absolute, `~` expanded. Default: <repo>.lanes next to the repository. */
    root?: string;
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
    /** A support task `hs landing run` lands each entry with, given the ref names as "$@" (default: hs land). */
    queue_support?: string;
    /** NS-490: a named step `hs landing run` takes after each landing. Only "push": git push to the trunk's configured upstream. Anything else is refused. */
    publish?: string;
    /** NS-490: `hs landing run` removes a landed lane (worktree and branch) once it has nothing trunk lacks. */
    tidy?: boolean;
  };
  /** NS-541: a queue kept elsewhere that `hs landing` shows beside its own. Read only; nothing hs does writes to it. */
  landing?: { external?: { command?: Command; shell?: boolean; /** seconds; default 30 */ timeout?: number } };
  agent?: Record<string, AgentProfile>;
  /**
   * What Haystack takes from the pals' outbox (hs intake): "ready" (a nomination that lifts an item in the plan),
   * "note" (a raw note for triage), "lookalike" (a note about two items). Default: all three; [] takes nothing.
   */
  pals?: { intake?: string[] };
  /** Which register kinds count toward each facet of `hs health` (defaults: defect/friction, feature/requirement, debt). */
  health?: { defects?: string[]; features?: string[]; debt?: string[] };
  /** Other repositories this one keeps an eye on, read-only (`hs fleet`); paths relative to this root. */
  fleet?: { projects?: string[] };
  /** Module boundaries: which parts may import which, and cycles; a ratchet over the set of violations (hs boundaries). */
  boundary?: Record<string, { modules: Record<string, string | string[]>; allow?: Record<string, string[]>; files?: string[]; ignore?: string[]; types?: boolean; baseline?: string; language?: string; roots?: string[];
    /** Which register capabilities belong to which module, for placing an item that cites no file (hs domains): `{ haystack = ["register", "atlas"] }`. */
    capabilities?: Record<string, string[]> }>;
}

export type Posture = "observe" | "recommend" | "dispatch";

export interface RunnerConfig {
  kind: "local" | "cloud";
  endpoint?: string;
  command?: string;
}

export interface PilotConfig {
  kind: "local-model" | "frontier-model" | "external-agent" | "deterministic";
  endpoint?: string;
  model?: string;
  max_steps?: number;
}

export interface ScheduleConfig {
  cron: string;
  /** A capability to run directly, e.g. "verify" or "repo:test". */
  run?: string;
  /** A goal for a pilot, e.g. "summarize open defects". */
  task?: string;
  pilot?: string;
  /** Steer toward the plan: dispatch the next best agent-owned item to this agent profile, if there is room. */
  steer?: string;
  /** Post a `needle report` over this many days to the room. */
  report?: number;
  max_in_flight?: number;
  max_review?: number;
}

export interface NeedleConfig {
  repository: {
    id: string;
    provider?: string;
    remote?: string;
  };
  space_needle?: {
    connection?: string;
    posture?: Posture;
    mode?: "local" | "cloud" | "hybrid";
    /** A running job with no progress for this long is stopped and handed to a person (NS-175). Default 60. */
    stall_minutes?: number;
  };
  runner?: Record<string, RunnerConfig>;
  pilot?: Record<string, PilotConfig>;
  schedule?: Record<string, ScheduleConfig>;
  /** The room's listening agent: a pilot from [pilot.*] that answers with read-only capabilities, or "off". */
  chat?: { pilot?: string };
  /** The local postbox (docs/rfc/0001-postbox.md). */
  postbox?: {
    /** Post to the person's inbox, as the agent, when an agent's patch is ready for review or its job fails. */
    inbox?: boolean;
    /** Put each `needle report` on the shelf. */
    publish_reports?: boolean;
    /** Announce through this pal (its outlets: the inbox, system notifications, Slack) instead of posting as the agent. */
    voice?: string;
    /** Wake pals on their schedules while needle serve runs its schedules. */
    pals?: boolean;
  };
}

async function parseToml<T>(root: string, name: string): Promise<T> {
  const file = Bun.file(`${root}/${name}`);
  if (!(await file.exists())) throw new Error(`no ${name} in ${root}; run '${name === ".haystack" ? "hs init" : "needle init"}' to create one`);
  return Bun.TOML.parse(await file.text()) as T;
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

export async function readHaystackConfig(root: string): Promise<HaystackConfig> {
  return normalizeHaystackConfig(await parseToml<HaystackConfig>(root, ".haystack"));
}

export function readNeedleConfig(root: string): Promise<NeedleConfig> {
  return parseToml<NeedleConfig>(root, "Needlefile");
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
