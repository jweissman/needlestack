// hs init: read what a repository already declares (package scripts, a support wrapper such as script/support,
// tests, CI workflows, a register in its own words, held baselines) and propose a .haystack that names it. Nothing
// is invented: every support task points at a command the repository already runs, and the register keeps its
// own file, columns and words.

import { Glob } from "bun";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { EFFECTS, commandForm, readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { indexZ, inScope, statusLines, statusZ } from "./gitmemo.ts";
import { pinnable } from "./version.ts";
import { DEFAULT_VERIFY } from "./requirements.ts";
import { isBuiltin } from "./support-scripts.ts";
import { leaves } from "./held.ts";
import { DEFAULT_KINDS, leadingState, STATE_WORDS, stateOf } from "./register-words.ts";
import { aliasOf, parseRegister } from "./register-parse.ts";
import { noIdColumn, otherIdColumn, testsOf, trunkName, type Tests } from "./init-find.ts";

export interface Discovery {
  manager: "bun" | "npm" | "pnpm" | "yarn" | undefined;
  scripts: Record<string, string>;
  testFiles: number;
  /** Test files of every language, and the command for Python's (NS-1111). */
  tests?: Tests;
  ci: { file: string; runs: string[] }[];
  /** The first register found (kept for callers that want one). */
  register: string | undefined;
  /** The registers chosen to read: current ones, most register-like first, a few at most (observe one authority first). */
  registers: string[];
  /** Every register-like file found, chosen or not, and why (NS-268). */
  candidates?: Candidate[];
  /** Lists of open tasks (`- [ ] words`) that hs cannot follow, for no task has an id. */
  unnumbered?: { file: string; open: number }[];
  /** Lists whose ids are in a column by another name, so that nothing of them is read (NS-1119). */
  unread?: { file: string; column: string }[];
  /** Every state word the registers use, and which state it means (undefined: nobody knows yet). */
  states: { word: string; state: string | undefined; count: number }[];
  /** The words the chosen registers use for a kind that hs does not know of itself (NS-1130). */
  kinds?: string[];
  /** A feature map: a Markdown file of `- \`capability\`` lines under headings, pinned ones first. */
  atlas?: { file: string; capabilities: number; pins: number };
  /** Tasks from a Makefile, justfile or Rakefile, and per-task scripts (script/test, bin/setup) (NS-213). */
  tasks?: { name: string; command: string; from: string }[];
  /** A support wrapper the repository already uses (script/support, bin/dev …) and its commands. */
  wrapper: { path: string; commands: string[] } | undefined;
  /** The text of each wrapper command's case arm, so what it does can be read before it is called read-only (NS-359). */
  wrapperBodies?: Record<string, string>;
  /** Held numbers: JSON baselines, ratchets and censuses already checked in. */
  baselines: string[];
  /**
   * A planning appliance the repository already owns (issue #5, NS-355): a haystack-like script or command whose
   * gate is the authority. Then hs offers provider adoption first and reads no table beside it as a register.
   */
  controlPlane?: { evidence: string[]; verify?: string; provide?: string; items?: string; runner?: string; guessed: boolean };
}

export interface Candidate {
  /** Some row names an area (capability): such a list is its own map until someone writes one. */
  areas?: true;
  file: string;
  rows: number;
  open: number;
  /**
   * current: a live register; history: an archive or record; generated: a file that says not to edit it;
   * incidental: a sprint, report or status page, which mentions work but is not where it is kept.
   */
  kind: "current" | "history" | "generated" | "incidental";
  /** high: named like a register, with stated rows; low: anything else hs would be guessing about. */
  confidence?: "high" | "low";
  /** Rows with a state cell: a file named like a register with none is prose, never chosen over one with rows. */
  stated?: number;
  /** The file's own words that it holds no live rows ("no longer holds live rows", "superseded by"). */
  retired?: string;
  chosen: boolean;
  why: string;
}

/** At most this many registers are proposed; the rest are listed, for a person to add. */
const MOST = 3;
const HISTORY = /(^|[/._-])(archive[sd]?|history|historical|old|legacy|records?|done|closed|retired|attic)([/._-]|$)/i;
const GENERATED = /\b(generated|do not edit|don't edit|auto-?generated|cache only)\b/i;
// A file that says, near its top, it is no longer where live rows are kept (Kyrie's retrial, PR #2 item 2).
const RETIRED = /\b(no longer (?:holds?|keeps?|contains?|has|tracks?)\b[^.\n]{0,30}\b(?:rows|items|entries|work|issues|bugs)|superseded by|has moved to|now lives? in|kept for (?:the )?record|is (?:frozen|retired))\b/i;
// Design and decision documents describe capabilities; they are a map only if they carry pins.
const DESIGN = /(^|\/)(design|designs|decisions?|adrs?|rfcs?|proposals?)\//i;

// Where a repository keeps its own door: a script that takes a command word (script/support land, bin/dev test).
const WRAPPERS = ["script/support", "scripts/support", "bin/support", "script/dev", "scripts/dev", "bin/dev", "script/run", "scripts/run", "bin/run", "script/task", "scripts/task"];
// Commands that are the wrapper talking about itself.
const SELF = new Set(["help", "usage", "-h", "--help", "*"]);
const REGISTER_NAMES = /(register|backlog|bugs?|issues|defects|todo|tasks|tickets|punchlist|roadmap)/i;
// Pages that mention work without keeping it (issue #5: Kyrie's current-sprint table and nightly report were proposed).
const INCIDENTAL = /(^|[/._-])(sprints?|current-sprint|nightly|reports?|status|standups?|weekly|daily|retros?|minutes|release-notes)([/._-]|$)/i;
// A planning appliance's names: a script, bin or tool named for it, or a package script.
const APPLIANCE = /^(scripts?|bin|tools?)\/(haystack|planning|census|feature-?map)[\w.-]*$/i;

const CODE = /\.(ts|tsx|js|mjs|py|rb)$/;
const RUN = /\b(bun|node|tsx|python3?|ruby|deno run)\s+(?:--?[\w-]+\s+)*(\.?\.?\/?[\w./-]+\.(?:ts|tsx|js|mjs|py|rb))((?:\s+[^&|;]+)?)/;
const runner = (file: string) => (/\.(ts|tsx|js|mjs)$/.test(file) ? `bun ${file}` : /\.py$/.test(file) ? `python3 ${file}` : /\.rb$/.test(file) ? `ruby ${file}` : `./${file}`);

/**
 * The modes a script's own text declares (NS-477): a CLI dispatch (`command === 'verify'`, `case "verify"`), a usage
 * line naming the script (`scripts/haystack.ts verify [--json]`) or a help line (`verify [--json]`). The text is read,
 * never run. A mode that only appears in prose or in a name is not seen. `json` says the declaring line mentions json.
 */
export function declaredModes(file: string, text: string): Map<string, { json: boolean }> {
  const modes = new Map<string, { json: boolean }>();
  const note = (mode: string, line: string) => {
    if (!/^[a-z][\w:-]*$/.test(mode) || SELF.has(mode)) return;
    modes.set(mode, { json: modes.get(mode)?.json || /json/i.test(line) });
  };
  const base = file.split("/").pop()!.replace(/[.]/g, "\\.");
  for (const line of text.split("\n")) {
    for (const m of line.matchAll(/\b(?:command|cmd|mode|sub|subcommand|action|verb|arg)\s*={2,3}\s*['"`]([\w:-]+)['"`]/g)) note(m[1]!, line);
    for (const m of line.matchAll(/\bcase\s+['"`]([\w:-]+)['"`]\s*:/g)) note(m[1]!, line);
    for (const m of line.matchAll(new RegExp(`${base}\\s+([a-z][\\w-]*)`, "g"))) note(m[1]!, line);
    const help = line.match(/^[\s'"`#*|-]*([a-z][\w-]*)\s+(?:\[--?[\w-]+|<[\w-]+>|--[\w-]+)/);
    if (help && /^\s*['"`#*|-]*\s*[a-z]/.test(line) && !/\b(const|let|var|return|if|for|import|export|function)\b/.test(help[1]!)) note(help[1]!, line);
  }
  return modes;
}

/**
 * NS-355, NS-477: the repository's own control plane, if it has one: what says so, its gate, and a provider command.
 * Candidates are ranked by evidence: a script another script or a CI step runs as a gate, then a gate-named package
 * script, then any package script that runs it, then a name alone. The oracle is the command package.json wires, with
 * `--json` only if the script declares it; no mode is proposed that the script's text has not declared.
 * `texts` is what hs read of the candidate files (never run).
 */
export function controlPlane(scripts: Record<string, string>, files: string[], texts: Record<string, string> = {}, ci: string[] = []): Discovery["controlPlane"] {
  const evidence: string[] = [];
  const fileSet = new Set(files);
  const chainedBy = (name: string): string | undefined => {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:\\b(?:run|run-s|run-p)\\s+(?:-\\S+\\s+)*|\\b(?:npm|yarn|pnpm|bun)\\s+)${esc}(?![\\w:-])`);
    for (const [other, command] of Object.entries(scripts)) if (other !== name && re.test(command)) return `package.json script "${other}"`;
    for (const run of ci) if (re.test(run)) return "a CI step";
    return undefined;
  };
  type Found = { file: string; script: string; wired: string; rank: number; why: string };
  const found = new Map<string, Found>();
  let verify: string | undefined;
  for (const [name, command] of Object.entries(scripts)) {
    // The script init wires itself ("haystack": "hs verify"): it is hs, not a control plane of the repository's own.
    if (/^\s*(hs|haystack)(\s|$)/.test(command)) continue;
    const planning = /haystack|census|feature-?map|planning/i.test(`${name} ${command}`);
    if (planning) evidence.push(`package.json script "${name}": ${command}`);
    if (!verify && /\bverify\b/.test(`${name} ${command}`) && /--json\b/.test(command) && (planning || /haystack|census|plan/i.test(command)) && !RUN.test(command)) verify = command;
    const m = command.match(RUN);
    const file = m?.[2]?.replace(/^\.\//, "");
    if (!m || !file || !fileSet.has(file) || !(APPLIANCE.test(file) || planning)) continue;
    const chain = chainedBy(name);
    const gateNamed = /haystack|verify|check|census|gate/i.test(name);
    const rank = chain ? 3 : gateNamed ? 2 : 1;
    const why = chain ? `script "${name}" runs it, and ${chain} runs that script as a gate` : gateNamed ? `package.json script "${name}" wires it as a check` : `package.json script "${name}" runs it, not as a check`;
    const wired = `${m[1]} ${m[2]}${m[3] ? m[3] : ""}`.trim().replace(/\s+/g, " ");
    const old = found.get(file);
    const modal = (w: string) => /\.\w+\s+[a-z]/.test(w);
    if (!old || rank > old.rank || (rank === old.rank && !modal(old.wired) && modal(wired))) found.set(file, { file, script: name, wired, rank, why });
  }
  const appliance = files.filter((f) => APPLIANCE.test(f)).sort();
  const ranked = [...found.values()].sort((a, b) => b.rank - a.rank || a.file.localeCompare(b.file));
  const named = appliance.filter((f) => !found.has(f));
  for (const f of ranked) evidence.push(`${f.file}: ${f.why}`);
  for (const f of named) evidence.push(`${f}: a planning appliance by its name`);
  if (!evidence.length) return undefined;
  const best = ranked[0];
  const file = best?.file ?? appliance[0];
  const run = file ? runner(file) : undefined;
  const modes = file && texts[file] ? declaredModes(file, texts[file]!) : new Map<string, { json: boolean }>();
  let guessed = false;
  let provide: string | undefined;
  let items: string | undefined;
  if (best) {
    const wiredMode = best.wired.match(/\.\w+\s+([a-z][\w:-]*)/)?.[1];
    const base = wiredMode ? best.wired.replace(/\s+--json\b/, "") : undefined;
    const vm = modes.get("verify");
    if (wiredMode === "verify" && base) verify = vm?.json || /--json\b/.test(best.wired) ? `${base} --json` : base;
    else if (vm && run) verify = `${run} verify${vm.json ? " --json" : ""}`;
    if (modes.has("provide")) provide = `${run} provide`;
    for (const w of ["issues", "items", "list"]) if (modes.get(w)?.json && run) { items = `${run} ${w} --json`; break; }
  } else {
    guessed = true;
    verify = undefined;
  }
  return { evidence, ...(verify ? { verify } : {}), ...(provide ? { provide } : {}), ...(items ? { items } : {}), ...(run ? { runner: run } : {}), guessed };
}

/** The command words of a wrapper script: shell `case` arms (`land)`, `test|t)`), else none. */
export function wrapperCommands(text: string): string[] {
  return Object.keys(wrapperArms(text));
}

/** Each command word of a wrapper and the text of its arm (the rest of its line, and the lines up to the next arm). */
export function wrapperArms(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let inCase = 0;
  let current: string[] = [];
  for (const line of text.split("\n")) {
    if (/^\s*case\b.*\bin\s*$/.test(line)) {
      inCase++;
      if (inCase > 1) for (const n of current) out[n] += `${line}\n`;
    } else if (/^\s*esac\b/.test(line)) {
      if (inCase > 1) for (const n of current) out[n] += `${line}\n`;
      inCase = Math.max(0, inCase - 1);
      if (!inCase) current = [];
    } else if (inCase === 1) {
      const m = /^\s*([A-Za-z0-9_:*"'|-]+(?:\s*\|\s*[A-Za-z0-9_:*"'-]+)*)\)(.*)$/.exec(line);
      if (m) {
        const names = m[1]!.split("|").map((w) => w.trim().replace(/^["']|["']$/g, ""));
        const name = names.find((w) => !SELF.has(w));
        current = [];
        if (name && !names.some((w) => SELF.has(w))) {
          if (!(name in out)) out[name] = "";
          current = [name];
          out[name] += `${m[2]}\n`;
        }
      } else for (const n of current) out[n] += `${line}\n`;
    } else if (inCase > 1) for (const n of current) out[n] += `${line}\n`;
  }
  return out;
}

// What a support task may do is never guessed down (NS-359). A heuristic here only ever raises the authority a task
// needs; a task is called read-only only when its name says so and what can be read of it agrees.
const READ_NAME = /^(test|tests|spec|specs|check|lint|typecheck|type-check|tsc|format-check|fmt-check)([-:_.][A-Za-z0-9_.-]*)?$/;
const RUNNER = /^\s*(?:(?:bun|npm|pnpm|yarn|npx|bunx)\s+(?:run\s+)?|cargo\s+|go\s+|make\s+|just\s+|rake\s+|bundle\s+exec\s+|python3?\s+-m\s+)?(?:test|tests|spec|check|lint|clippy|vet|tsc|eslint|vitest|jest|pytest|rspec|mocha|unittest|biome|prettier\s+--check|ruff\s+check|mypy)\b/;
const RISKS: [string, RegExp][] = [
  ["changes git history or branches", /\bgit\s+(?:-\S+\s+)*(?:push|rebase|cherry-pick|commit|merge|reset|checkout|switch|tag|stash|clean|add|am|apply|worktree|pull|fetch|branch|revert)\b/],
  ["removes or moves files", /(?:^|[\s;&|(`])(?:rm|mv|rmdir|unlink|shred)\s/],
  ["changes files in place", /(?:^|[\s;&|(`])(?:cp|ln|chmod|chown|dd|tee|touch|mkdir|install)\s|\bsed\s+(?:\S+\s+)*-i/],
  ["writes a file by redirection", /(?:^|[^0-9&>])>>?\s*(?!&|\/dev\/null)[^\s&]/],
  ["reaches the network or a remote", /(?:^|[\s;&|(`])(?:curl|wget|gh|ssh|scp|rsync|nc|hub)\s/],
  ["runs another command it cannot see", /(?:^|[\s;&|(`])(?:eval|exec|xargs|sudo|docker|kill|pkill|nohup)\s|\|\s*(?:ba|z)?sh\b|\$\(|`/],
  ["installs or publishes", /\b(?:npm|bun|yarn|pnpm)\s+(?:install|add|publish|link)\b|\b(?:pip|gem|brew)\s+install\b/],
];
const WRITES = /^(land|ship|merge|batch|release|deploy|publish|push|tag|fix|format|fmt|bump|version)\b/;

export interface SupportClass {
  permissions: string[];
  /** Why, in a sentence: what the heuristic saw. */
  why: string;
}

/**
 * The permissions init proposes for one support task. `body` is what can be read of what the task does (a script's
 * command, a wrapper's case arm); undefined where only the name is known.
 */
export function classifySupport(name: string, body: string | undefined): SupportClass {
  const risks = body === undefined ? [] : RISKS.filter(([, re]) => re.test(body)).map(([what]) => what);
  if (WRITES.test(name)) return { permissions: ["repository:write"], why: `named "${name}", which lands, merges, releases or changes files${risks.length ? `; its text also ${risks.join(", ")}` : ""}; a name only ever raises authority` };
  if (risks.length) return { permissions: ["unknown"], why: `its text ${risks.join(", ")}, so it is not read-only, and what it does is not proven; declare its permissions to run it through an agent` };
  if (READ_NAME.test(name) && (body === undefined || RUNNER.test(body)))
    return { permissions: ["repository:read"], why: body === undefined ? `named "${name}", a word for a check; its body was not read, so confirm it` : `named "${name}" and runs a known check command with no write, network or history change in its text; confirm it` };
  return { permissions: ["unknown"], why: `nothing proves "${name}" is read-only${body === undefined ? " (only its name is known)" : " (its text is not a known check command)"}; declare its permissions to run it through an agent` };
}

export interface EffectsClass {
  effects: string[];
  why: string;
}

const GIT_EFFECTS: Record<string, string[]> = {
  status: ["repo:read"], diff: ["repo:read"], log: ["repo:read"], show: ["repo:read"], "rev-parse": ["repo:read"], "ls-files": ["repo:read"],
  push: ["remote:write", "history:write"], fetch: ["remote:read"], pull: ["remote:read", "history:write", "worktree:write"],
  commit: ["history:write"], add: ["history:write"], tag: ["history:write"], branch: ["history:write"], rebase: ["history:write", "worktree:write"],
  merge: ["history:write", "worktree:write"], reset: ["history:write", "worktree:write"], "cherry-pick": ["history:write", "worktree:write"],
  revert: ["history:write", "worktree:write"], checkout: ["history:write", "worktree:write"], switch: ["history:write", "worktree:write"],
};

/**
 * NS-360: the effects init proposes for one support task, only when its text proves them (the same conservative rules as
 * permissions). undefined means unknown: effects stay absent. Anything init cannot read (a network client, a
 * substituted or hidden command, an install, an unlisted git verb) proves nothing.
 */
export function classifyEffects(name: string, body: string | undefined): EffectsClass | undefined {
  if (body === undefined) return undefined;
  const found = new Set<string>(["repo:read"]);
  const saw: string[] = [];
  for (const m of body.matchAll(/\bgit\s+(?:-\S+\s+)*([a-z-]+)/g)) {
    const e = GIT_EFFECTS[m[1]!];
    if (!e) return undefined;
    for (const x of e) found.add(x);
    saw.push(`git ${m[1]}`);
  }
  if (/\bgit\b/.test(body) && !saw.length) return undefined;
  for (const [what, re] of RISKS) {
    if (!re.test(body)) continue;
    if (what === "removes or moves files" || what === "changes files in place" || what === "writes a file by redirection") { found.add("worktree:write"); saw.push(what); }
    else if (what !== "changes git history or branches") return undefined;
  }
  if (!saw.length && !(READ_NAME.test(name) && RUNNER.test(body))) return undefined; // nothing seen, nothing proven
  const effects = EFFECTS.filter((e) => found.has(e)) as string[];
  return { effects, why: saw.length ? `its text ${[...new Set(saw)].join(", ")}` : `named "${name}" and runs a known check command with nothing else in its text` };
}

const LOCKFILES = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
] as const;

// npm lifecycle hooks run on their own; naming them as support would be noise.
const LIFECYCLE = /^(pre|post)|^(install|prepare|prepublishOnly|prepack|postpack)$/;

const exists = (root: string, path: string) => Bun.file(join(root, path)).exists();

// Never worth walking: dependencies, builds and caches.
const HEAVY = /(^|\/)(node_modules|vendor|dist|build|target|coverage|\.venv|venv|__pycache__)\//;

/**
 * The repository's files. In a git repository, git's own list (tracked and untracked, minus what .gitignore leaves
 * out), which never walks node_modules or a build directory; elsewhere, a scan that skips them.
 */
export async function filesOf(root: string): Promise<string[] | undefined> {
  if (!(await Bun.file(join(root, ".git")).exists()) && !(await exists(root, ".git/HEAD"))) return undefined;
  const proc = Bun.spawn(["git", "ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, stdout: "pipe", stderr: "ignore" });
  // A listing that takes past 20s is not worth waiting for: fall back to the scan, which skips dependencies.
  const timer = setTimeout(() => proc.kill(), 20_000);
  const text = await new Response(proc.stdout).text();
  clearTimeout(timer);
  if ((await proc.exited) !== 0) return undefined;
  return text.split("\0").filter((p) => p && !HEAVY.test(p));
}

/** The same files, where a report has the index and git status at hand: git is not asked to walk them again (NS-943). */
export function askedFiles(root: string): string[] | undefined {
  if (!inScope() || !existsSync(join(root, ".git"))) return undefined;
  const staged = indexZ(root);
  const status = staged.length ? statusZ(root) : null;
  if (status === null) return undefined;
  const untracked = statusLines(status).flatMap((l) => (l.startsWith("?? ") ? [l.slice(3)] : []));
  return [...new Set([...staged.map(([p]) => p), ...untracked])].filter((p) => p && !HEAVY.test(p));
}

async function count(root: string, pattern: string, limit = 1000, listed?: string[]): Promise<string[]> {
  const glob = new Glob(pattern);
  const out: string[] = [];
  if (listed) {
    for (const p of listed) if (glob.match(p) && !/(^|\/)\./.test(p)) out.push(p);
    return out.sort().slice(0, limit);
  }
  for await (const p of glob.scan({ cwd: root, dot: false })) {
    if (HEAVY.test(p)) continue;
    out.push(p);
    if (out.length >= limit) break;
  }
  return out.sort();
}

/** The files of held numbers: named for it anywhere, and anything in a ratchets/ or baselines/ folder. */
async function baselineFiles(root: string, listed?: string[]): Promise<string[]> {
  return [...new Set([...(await count(root, "**/*{baseline,ratchet,census}*.json", 200, listed)), ...(await count(root, "**/{ratchets,baselines}/*.json", 200, listed))])].sort();
}

/**
 * The numbers the repository already checks in, file by file, and whether a [ratchet.*] or a boundary gates each:
 * what hs ratchets --baselines lists, and what hs readiness counts as debt kept somewhere (NS-764).
 */
export async function heldNumbers(root: string, config: { ratchet?: Record<string, { baseline?: string; source?: string }>; boundary?: unknown }): Promise<{ path: string; valid: boolean; gated: boolean; held: [string, number][] }[]> {
  const boundaries = Object.values((config.boundary ?? {}) as Record<string, { baseline?: string }>);
  const named = new Set([...Object.values(config.ratchet ?? {}).flatMap((r) => [r.baseline, r.source]), ...boundaries.map((b) => b.baseline)].filter(Boolean));
  return Promise.all((await baselineFiles(root, askedFiles(root) ?? (await filesOf(root)))).map(async (path) => {
    try {
      return { path, valid: true, gated: named.has(path), held: leaves(await Bun.file(join(root, path)).json()).map((l): [string, number] => [l.path, l.value]) };
    } catch {
      return { path, valid: false, gated: named.has(path), held: [] };
    }
  }));
}

// `run:` steps of a GitHub Actions workflow, single-line or block (`run: |`).
export function workflowRuns(text: string): string[] {
  const runs: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!m) continue;
    const value = m[2]!.trim();
    if (value && !/^[|>][-+]?$/.test(value)) {
      runs.push(value.replace(/^(["'])(.*)\1$/, "$2"));
      continue;
    }
    const indent = m[1]!.length;
    while (i + 1 < lines.length && (lines[i + 1]!.trim() === "" || lines[i + 1]!.search(/\S/) > indent)) {
      const line = lines[++i]!.trim();
      if (line && !line.startsWith("#")) runs.push(line);
    }
  }
  return runs;
}

export async function discover(root: string): Promise<Discovery> {
  let manager: Discovery["manager"];
  for (const [file, pm] of LOCKFILES)
    if (await exists(root, file)) {
      manager = pm;
      break;
    }
  let scripts: Record<string, string> = {};
  const pkg = Bun.file(join(root, "package.json"));
  if (await pkg.exists()) {
    scripts = ((await pkg.json()) as { scripts?: Record<string, string> }).scripts ?? {};
    // NS-603: with no lockfile, a script that starts with `bun ` says which runner the repository uses.
    manager ??= Object.values(scripts).some((v) => /^\s*bun\s/.test(String(v))) ? "bun" : "npm";
  }
  const listed = await filesOf(root);
  const testFiles = (await count(root, "**/*.{test,spec}.{ts,tsx,js,jsx,mjs,cjs}", 100_000, listed)).length;
  const ci: Discovery["ci"] = [];
  for (const file of await count(root, ".github/workflows/*.{yml,yaml}", 1000, listed?.filter((p) => p.startsWith(".github/"))))
    ci.push({ file, runs: workflowRuns(await Bun.file(join(root, file)).text()) });
  // Registers: any Markdown table with an id column and a status column, or any id table in a file named like one.
  const candidates: Candidate[] = [];
  const unnumbered: NonNullable<Discovery["unnumbered"]> = [];
  const unread: NonNullable<Discovery["unread"]> = [];
  let atlas: Discovery["atlas"];
  const cells = new Map<string, string[]>();
  const kindsIn = new Map<string, string[]>();
  for (const file of await count(root, "**/*.md", 2000, listed)) {
    if (/(^|\/)(CHANGELOG|LICENSE)/i.test(file)) continue;
    const text = await Bun.file(join(root, file)).text();
    // A feature map: capabilities under headings, the more pinned the likelier.
    const caps = (text.match(/^\s*[-*]\s+`[^`]+`/gm) ?? []).length;
    const pins = (text.match(/^\s+[-*]\s+pin\b/gm) ?? []).length;
    if (caps >= 2 && /^##\s/m.test(text) && (pins || (/(atlas|features?|capabilit)/i.test(file) && !DESIGN.test(file))) && !GENERATED.test(text.split("\n").slice(0, 12).join("\n")) && !HISTORY.test(file))
      if (!atlas || pins > atlas.pins) atlas = { file, capabilities: caps, pins };
    const all = parseRegister(text, file);
    const rows = all.filter((r) => "status" in r.cells || "state" in r.cells);
    const tasks = all.length || !REGISTER_NAMES.test(file) || HISTORY.test(file) ? 0 : (text.match(/^\s*[-*] \[ \] \S/gm) ?? []).length;
    if (tasks) unnumbered.push({ file, open: tasks });
    const column = !all.length && REGISTER_NAMES.test(file) && !HISTORY.test(file) && !INCIDENTAL.test(file) ? otherIdColumn(text) : undefined;
    if (column) {
      unread.push({ file, column });
      continue;
    }
    if (!rows.length && !(REGISTER_NAMES.test(file) && (all.length || /^\|.*\bid\b/im.test(text)))) continue;
    const states = rows.map((r) => r.cells.status ?? r.cells.state ?? "");
    const open = states.filter((c) => (leadingState(c, STATE_WORDS)?.state ?? stateOf(c.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase(), STATE_WORDS)) !== "closed").length;
    const head = text.split("\n").slice(0, 20).join("\n");
    const retired = head.match(RETIRED)?.[0];
    const kind: Candidate["kind"] = GENERATED.test(text.split("\n").slice(0, 12).join("\n")) ? "generated" : retired || HISTORY.test(file) ? "history" : INCIDENTAL.test(file) ? "incidental" : "current";
    const confidence = REGISTER_NAMES.test(file) && rows.length ? "high" : "low";
    candidates.push({ file, rows: rows.length || all.length, open, kind, confidence, stated: rows.length, ...(all.some((r) => Object.entries(r.cells).some(([name, v]) => aliasOf(name) === "capability" && v)) ? { areas: true as const } : {}), ...(retired ? { retired } : {}), chosen: false, why: "" });
    cells.set(file, states);
    kindsIn.set(file, all.flatMap((r) => Object.entries(r.cells).flatMap(([name, v]) => (aliasOf(name) === "kind" && v.trim() ? [v.trim().toLowerCase()] : []))));
  }
  // Observe one authority first: current registers, named like one, with the most still open, a few at most.
  const rank = (c: Candidate) => [Number(REGISTER_NAMES.test(c.file)), c.open, c.rows];
  candidates.sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]! || a.file.localeCompare(b.file);
  });
  let taken = 0;
  // Confidence, not a quota: a register's name alone never fills a place while a file with stated rows exists.
  const anyStated = candidates.some((c) => c.kind === "current" && c.stated);
  const planeFiles = listed ?? (await count(root, "{scripts,script,bin,tools,tool}/*", 500));
  const texts: Record<string, string> = {};
  for (const f of planeFiles.filter((f) => CODE.test(f) && /^(scripts?|bin|tools?)\//.test(f)).slice(0, 200)) {
    const file = Bun.file(join(root, f));
    if (file.size <= 400_000) texts[f] = await file.text().catch(() => "");
  }
  const plane = controlPlane(scripts, planeFiles, texts, ci.flatMap((c) => c.runs));
  for (const c of candidates) {
    const facts = `${c.rows} row${c.rows === 1 ? "" : "s"}, ${c.open} open${c.confidence === "low" && c.kind === "current" ? ", confidence low" : ""}`;
    if (plane) c.why = `not read: the control plane is the authority while it is adopted as a provider (${facts})`;
    else if (c.kind === "generated") c.why = `generated: it says not to edit it (${facts})`;
    else if (c.kind === "incidental") c.why = `incidental: a sprint, report or status page mentions work but does not keep it (${facts}); hs init --register ${c.file} if it does`;
    else if (c.retired) c.why = `history: it says "${c.retired}" (${facts})`;
    else if (c.kind === "history") c.why = `history: its path says archive or record (${facts})`;
    else if (anyStated && !c.stated) c.why = `named like a register, but no row has a state (${facts})`;
    else if (taken >= MOST) c.why = `another current register; hs reads ${MOST} at first (${facts})`;
    else {
      c.chosen = true;
      taken++;
      c.why = `${REGISTER_NAMES.test(c.file) ? "named like a register" : "a table of ids with a status"} (${facts})`;
    }
  }
  const registers = candidates.filter((c) => c.chosen).map((c) => c.file);
  // The words the chosen registers use for their states: a narrative cell ("open (2026-12-03): acceptance: …") by
  // its leading word.
  const said = new Map<string, number>();
  for (const file of registers)
    for (const cell of cells.get(file) ?? []) {
      const word = leadingState(cell, STATE_WORDS)?.said ?? cell.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();
      if (word) said.set(word, (said.get(word) ?? 0) + 1);
    }
  const states = [...said].map(([word, n]) => ({ word, state: stateOf(word, STATE_WORDS), count: n })).sort((a, b) => b.count - a.count);
  const kinds = [...new Set(registers.flatMap((f) => kindsIn.get(f) ?? []))].filter((k) => !DEFAULT_KINDS.includes(k));
  let wrapper: Discovery["wrapper"];
  let wrapperBodies: Record<string, string> | undefined;
  for (const path of WRAPPERS) {
    if (!(await exists(root, path))) continue;
    if (!(statSync(join(root, path)).mode & 0o111)) continue;
    const text = await Bun.file(join(root, path)).text();
    wrapper = { path, commands: wrapperCommands(text) };
    wrapperBodies = wrapperArms(text);
    break;
  }
  const tasks = await taskSources(root, listed, wrapper?.path);
  const baselines = await baselineFiles(root, listed);
  const tests = await testsOf(root, listed ?? (await count(root, "**/*", 100_000)));
  return { manager, scripts, testFiles, tests, ci, register: registers[0], registers, candidates, ...(unnumbered.length ? { unnumbered } : {}), ...(unread.length ? { unread } : {}), ...(kinds.length ? { kinds } : {}), states, atlas: plane ? undefined : atlas, tasks, wrapper, ...(wrapperBodies ? { wrapperBodies } : {}), baselines, ...(plane ? { controlPlane: plane } : {}) };
}

/** `hs init --register PATH`: the person names the authority; hs reads only that. */
export function choose(d: Discovery, only: string[]): Discovery {
  const found = new Map((d.candidates ?? []).map((c) => [c.file, c]));
  d.candidates = [
    ...only.map((file) => ({ ...(found.get(file) ?? { file, rows: 0, open: 0, kind: "current" as const }), chosen: true, why: "named with --register" })),
    ...(d.candidates ?? []).filter((c) => !only.includes(c.file)).map((c) => ({ ...c, chosen: false, why: c.chosen ? c.why.replace(/^[^(]*/, "not named with --register ") : c.why })),
  ];
  d.registers = [...only];
  d.register = only[0];
  return d;
}

/** Makefile targets: `name:` rules, not variables (`:=`), patterns (`%`) or special targets (`.PHONY`). */
export function makeTargets(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?![=:])/gm)) if (!m[1]!.includes("%") && !out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

/** justfile recipes: `name args:` at the start of a line, not settings, aliases or assignments. */
export function justRecipes(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^@?([A-Za-z0-9][A-Za-z0-9_-]*)(?:\s+[^:=\n]*)?:(?!=)/gm))
    if (!/^(set|alias|export|import|mod)$/.test(m[1]!) && !out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

/** Rake tasks: `task :name`, `task name:` or `task "name"`. */
export function rakeTasks(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*task\s+(?::([A-Za-z0-9_]+)|["']([A-Za-z0-9_:-]+)["']|([A-Za-z0-9_]+):)/gm)) {
    const name = m[1] ?? m[2] ?? m[3]!;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

// Per-task scripts: everything in script/ (the "scripts to rule them all" convention), and bin/ entries named for a task.
const TASK_WORDS = /^(test|tests|setup|bootstrap|lint|build|check|ci|cibuild|dev|server|fmt|format|typecheck|release|deploy|console|update)$/;

async function taskSources(root: string, listed: string[] | undefined, wrapper: string | undefined): Promise<NonNullable<Discovery["tasks"]>> {
  const tasks: NonNullable<Discovery["tasks"]> = [];
  for (const [file, read, run] of [
    ["Makefile", makeTargets, (t: string) => `make ${t}`],
    ["justfile", justRecipes, (t: string) => `just ${t}`],
    ["Justfile", justRecipes, (t: string) => `just ${t}`],
    ["Rakefile", rakeTasks, (t: string) => `rake ${t}`],
  ] as const) {
    if (!(await exists(root, file))) continue;
    for (const t of read(await Bun.file(join(root, file)).text())) tasks.push({ name: t, command: run(t), from: `${file} ${file === "Rakefile" ? "task" : file === "Makefile" ? "target" : "recipe"} "${t}"` });
  }
  const scripts = listed ?? [...(await count(root, "{script,bin}/*", 200))];
  for (const path of scripts.filter((p) => /^(script|bin)\/[^/]+$/.test(p)).sort()) {
    if (path === wrapper) continue;
    const name = path.split("/")[1]!.replace(/\.(sh|bash|rb|py|ts|js)$/, "");
    if (path.startsWith("bin/") && !TASK_WORDS.test(name)) continue;
    try {
      if (!(statSync(join(root, path)).mode & 0o111)) continue;
    } catch {
      continue;
    }
    tasks.push({ name, command: path, from: `the ${path} script` });
  }
  return tasks;
}

// TOML bare keys allow [A-Za-z0-9_-]; `test:e2e` becomes `test-e2e`.
const key = (name: string) => name.replace(/[^A-Za-z0-9_-]+/g, "-");
const str = (s: string) => JSON.stringify(s);

type Task = [name: string, description: string, command: string, body: string | undefined];

// Roles a gate or a person needs a support task for (NS-373). Each lists its names best first (compared as TOML keys);
// a role takes the first present, else, for `test`, the shortest name starting with test.
const ROLES: { role: string; names: string[]; why: string }[] = [
  { role: "test", names: ["test", "test-ci", "test-unit", "tests", "spec", "specs"], why: "the test command a gate needs" },
  { role: "check", names: ["typecheck", "type-check", "check-types", "types", "tsc", "check", "check-fast"], why: "the type or static check a gate needs" },
  { role: "verify", names: ["verify", "ci", "precommit", "pre-commit", "check-all"], why: "this repository's own fast check, the one hs verify sits beside" },
  { role: "lint", names: ["lint", "lint-check", "eslint", "rubocop", "clippy"], why: "the lint a gate needs" },
  { role: "land", names: ["land", "ship", "merge", "finish", "queue-add", "queue"], why: "your landing procedure; [land] runs it" },
];
// A variant that runs forever, changes files, or only serves a person's editor is never the one a gate runs.
const NOT_A_GATE = /(^|-)(watch|dev|serve|server|start|fix|format|fmt|write|update|bench|debug|coverage|e2e|live)(-|$)/;

/**
 * Every task init found (the repository's own door first), and which of them it proposes: the best one per role in
 * ROLES, at most ROLES.length; the rest are found, not proposed. `all` proposes every one (--all-support).
 */
export function supportPlan(d: Discovery, all = false): { tasks: Task[]; wrapped: string[]; proposed: { name: string; why: string }[]; found: { name: string; from: string }[]; lander?: string } {
  const run = (name: string) => (d.manager === "npm" && name === "test" ? "npm test" : `${d.manager ?? "npm"} run ${name}`);
  // The repository's own door comes first: script/support land stays the way this repository lands.
  const wrapped = d.wrapper?.commands ?? [];
  // Words after the task name (`hs land feature-x`) reach the wrapper as "$@".
  const tasks: Task[] = wrapped.map((c) => [key(c), `${d.wrapper!.path} ${c}`, `${d.wrapper!.path} ${c} "$@"`, d.wrapperBodies?.[c] ?? ""]);
  const viaWrapper = (cmd: string) => !!d.wrapper && wrapped.some((c) => cmd.trim().replace(/^\.\//, "") === `${d.wrapper!.path} ${c}`);
  for (const n of Object.keys(d.scripts).filter((n) => !LIFECYCLE.test(n))) {
    if (viaWrapper(d.scripts[n]!) || tasks.some(([k]) => k === key(n))) continue;
    tasks.push([key(n), `package.json script "${n}": ${d.scripts[n]}`, run(n), d.scripts[n]]);
  }
  // The repository's other doors: make, just and rake targets, and a script per task (NS-213).
  for (const t of d.tasks ?? []) {
    if (tasks.some(([k]) => k === key(t.name)) || viaWrapper(t.command)) continue;
    tasks.push([key(t.name), t.from, t.command, undefined]);
  }
  if (!tasks.some(([n]) => n === "test") && d.testFiles && d.manager === "bun")
    tasks.unshift(["test", `Run the ${d.testFiles} test files with bun test`, "bun test", "bun test"]);
  const python = d.tests?.python;
  if (python && !tasks.some(([n]) => n === "test" || (/^test(-|$)/.test(n) && !NOT_A_GATE.test(n))) && !["tests", "spec", "specs"].some((n) => tasks.some(([k]) => k === n)))
    tasks.unshift(["test", `Run the ${python.files} Python test file${python.files === 1 ? "" : "s"} with ${python.runner}`, python.command, python.command]);
  const names = tasks.map(([n]) => n);
  const picked = new Map<string, string>();
  for (const r of ROLES) {
    let name = r.names.find((n) => names.includes(n) && !picked.has(n));
    if (!name && r.role === "test") name = names.filter((n) => /^test(-|$)/.test(n) && !NOT_A_GATE.test(n) && !picked.has(n)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
    if (name) picked.set(name, r.why);
  }
  const proposed = all ? names.map((name) => ({ name, why: picked.get(name) ?? "proposed by --all-support" })) : [...picked].map(([name, why]) => ({ name, why }));
  const found = all ? [] : tasks.filter(([n]) => !picked.has(n)).map(([name, from]) => ({ name, from }));
  // The repository's own landing task stays what it is: [land] support names it. Any other task named for a built-in
  // command would be shadowed for `hs NAME`, so it is proposed as NAME-script.
  const lander = wrapped.map(key).find((c, i) => /^(land|ship|merge)$/.test(wrapped[i]!) && picked.has(c) || (all && /^(land|ship|merge)$/.test(wrapped[i]!)));
  const rename = (n: string) => (isBuiltin(n) && n !== lander ? `${n}-script` : n);
  return { tasks: tasks.map(([n, ...rest]) => [rename(n), ...rest] as Task), wrapped, proposed: proposed.map((p) => ({ ...p, name: rename(p.name) })), found: found.map((f) => ({ ...f, name: rename(f.name) })), lander };
}

export function propose(d: Discovery, all = false): string {
  const out = ["# Proposed by `hs init` from what this repository already declares. Review before keeping.", ""];
  const registers = d.registers ?? (d.register ? [d.register] : []);
  if (d.controlPlane) {
    const p = d.controlPlane;
    out.push(
      `# Existing control plane detected${p.verify ? `: \`${p.verify}\`` : p.runner ? `: \`${p.runner}\`${p.guessed ? " (guessed from its name)" : ""}` : ""}.`,
      "# Candidates, strongest evidence first (the first is proposed; choose another if it is not the gate):",
      ...p.evidence.map((e) => `#   ${e}`),
      ...(p.guessed ? ["# hs has seen no script wire this as a gate and proposes no mode: name the command that verifies, then pass it as --oracle."] : []),
      ...(p.items && !p.provide ? [`# \`${p.items}\` lists the items a provider can map.`] : []),
      "# Preserve it as the authority and expose its facts through a provider; hs reads no table beside it as a register:",
      `#   hs adopt provider${p.provide ? ` --command ${str(p.provide)}` : ""}${p.verify ? ` --oracle ${str(p.verify)}` : ""}`,
      ...(p.provide ? [] : ["# (no provide mode is declared by the script, so no --command: adoption writes a provider skeleton to fill in)."]),
      "",
    );
    const seen = (d.candidates ?? []).slice(0, 20);
    if (seen.length) out.push("# Tables found, not read:", ...seen.map((c) => `#   ${c.file}: ${c.kind}, ${c.why}`), "");
  } else if (!registers.length) out.push("[register]", 'sources = ["docs/register.md"]   # not there yet: hs register add --id ID --what "…" --apply starts it', "");
  for (const u of d.unread ?? []) out.push(`# not read: ${noIdColumn(u.file, u.column)}`, "");
  if (registers.length) {
    // Why each register was chosen, and what was left for a person to add (NS-268).
    for (const c of (d.candidates ?? []).filter((c) => c.chosen)) out.push(`# reading ${c.file}: ${c.why}`);
    out.push("[register]", `sources = [${registers.map(str).join(", ")}]`);
    // The register's own words for its states, so they stay as written and `hs register set --state closed` writes
    // the repository's word. Common words are known without saying; these are the ones this register uses.
    const own = (d.states ?? []).filter((s) => s.state && s.word !== s.state);
    const unknown = (d.states ?? []).filter((s) => !s.state);
    if (own.length || unknown.length) {
      const by: Record<string, string[]> = {};
      for (const s of own) (by[s.state!] ??= []).push(s.word);
      const parts = Object.keys(STATE_WORDS).filter((k) => by[k]).map((k) => `${k} = [${by[k]!.map(str).join(", ")}]`);
      out.push(`states = { ${parts.join(", ")} }`);
      const shown = unknown.slice(0, 12).map((s) => str(s.word)).join(", ");
      if (unknown.length) out.push(`# These words are not known yet; add each under the state it means: ${shown}${unknown.length > 12 ? `, and ${unknown.length - 12} more` : ""}`);
    }
    if (d.kinds?.length) out.push(`kinds = [${[...DEFAULT_KINDS, ...d.kinds].map(str).join(", ")}]   # those hs knows, and yours: ${d.kinds.join(", ")}`);
    out.push('# census = "ratchets/identities.json"   # NS-391: hold every item, capability and pin ID; hs ratchets --update writes it, a vanished ID then fails verify by name');
    out.push("");
    const left = (d.candidates ?? []).filter((c) => !c.chosen);
    if (left.length) {
      out.push("# Also found, not read yet (add to sources once the first are right):");
      for (const c of left.slice(0, 20)) out.push(`#   ${c.file}: ${c.why}`);
      if (left.length > 20) out.push(`#   and ${left.length - 20} more`);
      out.push("");
    }
  }
  if (d.atlas)
    out.push(`# ${d.atlas.file}: a feature map, ${d.atlas.capabilities} capabilities and ${d.atlas.pins} pins`, "[atlas]", `source = ${str(d.atlas.file)}`, "");
  const { tasks, proposed, found, lander } = supportPlan(d, all);
  const whyOf = new Map(proposed.map((p) => [p.name, p.why]));
  // Permissions are proposed, never certified (NS-359): a task is read-only only where its name and text agree; else "unknown".
  for (const [name, description, command, body] of tasks.filter(([n]) => whyOf.has(n))) {
    const base = name.replace(/-script$/, ""); // a renamed task is classified as the script it runs
    const kind = base !== name && isBuiltin(base) ? base : name;
    const c = classifySupport(kind, body);
    if (!all) out.push(`# why proposed: ${whyOf.get(name)}`);
    const perms = `[${c.permissions.map(str).join(", ")}]`;
    out.push(`[support.${name}]`, `description = ${str(description)}`, `command = ${str(command)}`, ...(commandForm(command).form === "shell" ? ["shell = true"] : []), `permissions = ${perms}`, `permissions_inferred = ${perms}`, `permissions_why = ${str(c.why)}`);
    const fx = classifyEffects(kind, body);
    if (fx) {
      const list = `[${fx.effects.map(str).join(", ")}]`;
      out.push(`effects = ${list}`, `effects_inferred = ${list}`, `effects_why = ${str(fx.why)}`);
    }
    out.push("");
  }
  if (found.length) {
    out.push(`# Also found, not proposed (${found.length}): ${found.map((f) => f.name).join(", ")}`, "#   add one by hand: [support.NAME] command = \"…\" (hs init --all-support proposes them all, with permissions held to what its text proves)", "");
  }
  if (!tasks.length) out.push(d.tests?.count ? `# ${unrun(d.tests.count)}` : "# No package scripts, make, just or rake targets, task scripts or test files found; add [support.NAME] tasks by hand.", "");
  // NS-591: landing is where the README starts, so propose it. The gate is the default one written out (verify's checks, then the tests), so it can be edited; [land] publish is a comment until a person wants the push.
  const testTask = tasks.some(([n]) => n === "test" && whyOf.has(n));
  const publish = '# publish = "push"   # the queue (hs landing run) pushes trunk to its upstream after a landing; hs land itself never pushes';
  // Where no task is called test, the one check there is stands for it: without this table a landing would run nothing of the repository's own.
  const check = testTask ? undefined : tasks.map(([n]) => n).find((n) => whyOf.has(n) && /^(check|ci|lint|typecheck)(-script)?$/.test(n));
  const gated = testTask ? "test" : check;
  if (gated && !lander)
    out.push(`# why proposed: hs land gates a change with verify's checks and ${testTask ? "your tests (what it does without this table)" : `your ${gated} task, which no landing runs without this table`}; written out so you can edit it`, "[gate.land]", `requires = [${[...DEFAULT_VERIFY.requires, `repo:${gated}`].map(str).join(", ")}]`, "");
  if (lander) out.push(`[land]`, `support = ${str(lander)}   # hs land CHANGE runs ${d.wrapper!.path} ${lander}`, "");
  else if (gated) out.push("[land]", publish, "");
  if (d.baselines?.length && d.controlPlane) out.push(`# Held numbers already checked in: ${d.baselines.join(", ")}. The control plane keeps them; a provider can give them to hs later.`, "");
  else if (d.baselines?.length) {
    // Read as they are (NS-209): each number a held value, observed until a command gives today's reading.
    out.push(`# Held numbers already checked in: ${d.baselines.join(", ")}.`, "# Each number is read as it is; add command = \"…\" (JSON in the same shape) to judge today's against it.");
    const names = new Set<string>();
    for (const b of d.baselines.slice(0, 30)) {
      let name = key(b.split("/").at(-1)!.replace(/\.json$/, ""));
      while (names.has(name) || tasks.some(([k]) => k === name)) name = `${name}-2`;
      names.add(name);
      out.push(`[ratchet.${name}]`, `source = ${str(b)}`);
    }
    if (d.baselines.length > 30) out.push(`# and ${d.baselines.length - 30} more`);
    out.push("");
  }
  for (const { file, runs } of d.ci) {
    out.push(`# CI ${file} runs:`, ...(runs.length ? runs.map((r) => `#   ${r}`) : ["#   (no run steps)"]));
    const covered = new Set(tasks.flatMap(([, , c]) => [c, c.replace(/ "\$@"$/, "")]));
    const missing = runs.filter((r) => !covered.has(r));
    if (missing.length) out.push("#   steps not named above could become support tasks or pins.");
    out.push("");
  }
  return out.join("\n").trimEnd() + "\n";
}

/** The script names a repository runs as its fast check, best first: hs verify goes in front of the first one found. */
const CHECKS = ["check:fast", "check", "verify", "ci", "test:ci", "precommit", "test"];

/** The package manager a lockfile names, if any: CI installs dependencies only when a lockfile says how. */
async function lockedBy(root: string): Promise<string | undefined> {
  for (const [file, pm] of LOCKFILES) if (await exists(root, file)) return pm;
  return undefined;
}

export interface Wiring {
  /** package.json with a haystack script, and hs verify first in the fast check. */
  packageJson?: { path: string; next: string; says: string[] };
  /** NS-592: the change to the repository's own check script, proposed and not made unless asked (--wire-test). */
  proposed?: string[];
  /** A CI workflow that runs hs verify, when no workflow does yet. */
  workflow?: { path: string; text: string; trunk: string };
  /** A Makefile or justfile with a haystack target, first in its check target (NS-291). */
  tasks?: { path: string; next: string; says: string[] };
}

const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"];
const JUSTFILES = ["justfile", "Justfile", ".justfile"];

/**
 * A Makefile or justfile wired the way package.json is (NS-291), when asked (--wire-test): a haystack target that runs hs verify, made the
 * first prerequisite of the broadest check target, so `make check` (or `just test`) runs hs verify first. Nothing
 * when hs verify is already there; the rest of the file is kept as written.
 */
export function wireTasks(text: string, kind: "make" | "just"): { next: string; says: string[] } | undefined {
  if (/\b(hs|haystack) verify\b/.test(text)) return undefined;
  const lines = text.split("\n");
  // A rule or recipe header: `name:` or `name args:` (just), not an assignment (`:=`, `::=`) or a double-colon rule.
  const header = kind === "make" ? /^([A-Za-z_][\w.-]*)\s*:(?![:=])(.*)$/ : /^@?([A-Za-z_][\w-]*)((?:\s+[^:\s]+)*)\s*:(?![:=])(.*)$/;
  const targets = new Map<string, number>();
  lines.forEach((l, k) => {
    const m = header.exec(l);
    if (m && !targets.has(m[1]!)) targets.set(m[1]!, k);
  });
  if (targets.has("haystack")) return undefined;
  const says: string[] = [];
  const check = CHECKS.map((n) => n.replace(/:.*/, "")).find((n) => targets.has(n));
  if (check) {
    const k = targets.get(check)!;
    lines[k] = lines[k]!.replace(/:(?![:=])\s*/, ": haystack ").replace(/\s+$/, "");
    says.push(`put haystack first in "${check}": ${kind} ${check} runs hs verify first`);
  }
  // The recipe's indent: a tab for make; for just, whatever the file's recipes already use.
  const indent = kind === "make" ? "\t" : (/^([ \t]+)\S/m.exec(text)?.[1] ?? "    ");
  const block = kind === "make" ? [".PHONY: haystack", "haystack:", `${indent}hs verify`] : ["# Haystack's gate: the register, the atlas's pins, the ratchets and the boundaries", "haystack:", `${indent}hs verify`];
  says.unshift(`add a haystack ${kind === "make" ? "target" : "recipe"} that runs hs verify`);
  return { next: `${lines.join("\n").trimEnd()}\n\n${block.join("\n")}\n`, says };
}

/**
 * How to wire Haystack into what the repository already runs (the gists' integration: one script, first in the fast
 * check): a `haystack` script, `hs verify &&` in front of the check script, and a CI step. Nothing that is there already.
 */
export async function wiring(root: string, d: Discovery, opts: { wireTest?: boolean } = {}): Promise<Wiring> {
  const out: Wiring = {};
  const pkg = Bun.file(join(root, "package.json"));
  if (await pkg.exists()) {
    const text = await pkg.text();
    const json = JSON.parse(text) as { scripts?: Record<string, string> };
    const scripts = (json.scripts ??= {});
    const says: string[] = [];
    if (!Object.values(scripts).some((c) => /\bhs verify\b|\bhaystack verify\b/.test(c))) {
      // Never overwrite a script the repository already has under that name (Kyrie's own gate is "haystack").
      const name = !scripts.haystack ? "haystack" : "hs:verify";
      scripts[name] = "hs verify";
      says.push(`add "${name}": "hs verify"`);
      const check = CHECKS.find((n) => scripts[n]);
      if (check) {
        // The user's own script is theirs: hs proposes this line and writes it only when asked (NS-592; issue #10).
        if (opts.wireTest) {
          scripts[check] = `hs verify && ${scripts[check]}`;
          says.push(`put hs verify first in "${check}": hs verify && …`);
        } else (out.proposed ??= []).push(`package.json "${check}": hs verify && ${scripts[check]}   (left as it is; hs init --apply --wire-test writes it, or run hs verify yourself)`);
      }
    }
    if (says.length) {
      const indent = /\n( +)"/.exec(text)?.[1]?.length ?? 2;
      out.packageJson = { path: "package.json", next: `${JSON.stringify(json, null, indent)}\n`, says };
    }
  }
  // No package.json to wire: a Makefile or justfile, the same way (NS-291).
  if (!out.packageJson) {
    // The names as the directory lists them: on a case-insensitive disk "makefile" would answer for "Makefile".
    const here = new Set((await import("node:fs")).readdirSync(root));
    for (const [names, kind] of [[MAKEFILES, "make"], [JUSTFILES, "just"]] as const) {
      const name = names.find((n) => here.has(n));
      if (!name) continue;
      const wired = wireTasks(await Bun.file(join(root, name)).text(), kind);
      // Theirs, as package.json's check is (NS-1116): where hs is not installed a target that needs it breaks `make test`.
      if (wired && opts.wireTest) out.tasks = { path: name, ...wired };
      else if (wired) (out.proposed ??= []).push(`${name}: ${wired.says.join("; ")}   (left as it is; hs init --apply --wire-test writes it, or run hs verify yourself)`);
      break;
    }
  }
  const covered = d.ci.some(({ runs }) => runs.some((r) => /\bhs verify\b|\bhaystack verify\b|run haystack\b/.test(r)));
  if (!covered && !(await Bun.file(join(root, ".github/workflows/haystack.yml")).exists())) {
    const set = (await readHaystackConfig(root).catch(() => undefined))?.land?.trunk;
    const trunk = trunkName(root, set);
    out.workflow = { path: ".github/workflows/haystack.yml", text: workflow("hs", pinnable(), (await lockedBy(root)) ?? null, undefined, trunk), trunk };
  }
  return out;
}

/** Where the feature map is when nobody says otherwise. */
export const MAP = "docs/atlas.md";
/** What a new map says of itself: how a promise is written, quoted, so that the example is not read. */
const NEW_MAP = `# What it does

Under each thing the product does, write what you promise about it and the test that proves it. \`hs verify\` then fails when that test is gone, and \`hs check\` runs it:

> - \`basket\` The basket
>   - pin: only whole fruit is sold → test/basket.test.ts › half a fruit is refused

## The product
`;

const unrun = (n: number) => `${n} test file${n === 1 ? "" : "s"}, and no command known that runs ${n === 1 ? "it: nothing will run it" : "them: nothing will run them"}. Write [support.test] with command = "…" in .haystack`;

/** What hs found and will leave alone: said before anything is written, and again when it is. */
function passedOver(d: Discovery): [string, string][] {
  const { proposed, lander } = supportPlan(d);
  const unran = d.tests?.count && !lander && !d.controlPlane && !proposed.some((p) => p.name === "test");
  const lists = (d.unread ?? []).slice(0, 3).map((u): [string, string] => ["not read", noIdColumn(u.file, u.column)]);
  return [...lists, ...(unran ? [["tests", unrun(d.tests!.count)] as [string, string]] : [])];
}

/** What setting up comes to, for someone who has never seen hs: each file, and what it is for. The .haystack itself is under it. */
function inShort(root: string, d: Discovery, wire: Awaited<ReturnType<typeof wiring>>, map: boolean): string {
  const registers = d.registers ?? (d.register ? [d.register] : []);
  const test = supportPlan(d, false).proposed.find((p) => p.name === "test");
  const rows: [string, string][] = [
    ["your list", registers.length ? registers.join(", ") : "docs/register.md, started by your first hs bug or hs feature"],
    // Said, for it was passed over without a word: a list that is there, and hs that says 0 open.
    ...(d.unnumbered ?? []).slice(0, 3).map((u): [string, string] => ["not read", `${u.file}: ${u.open} open task${u.open === 1 ? " has" : "s have"} no id to call ${u.open === 1 ? "it" : "them"} by. Write - [ ] T-1 … and hs init reads the list`]),
    ["promises", d.atlas?.file ?? (map ? `${MAP}, a new page: what the product does, and the test that proves each promise` : "")],
    ["tests", test ? "your own test command, run by hs test and before a change lands" : ""],
    ...passedOver(d),
    ["every push", wire.workflow ? `${wire.workflow.path}, which runs hs verify on each pull request and push to ${wire.workflow.trunk}` : ""],
    ["settings", ".haystack, shown below; every line of it is yours to change"],
  ];
  return [`hs init sets up ${root.split(/[\\/]/).at(-1)}:`, "", ...rows.filter(([, v]) => v).map(([k, v]) => `  ${k.padEnd(12)}${v}`), "", "nothing is written yet: hs init --apply writes it", ""].join("\n");
}

export async function init(root: string, apply: boolean, only: string[] = [], all = false, json = false, wireTest = false): Promise<number> {
  const d = await discover(root);
  // A list named but not readable is refused, not taken for one with nothing in it (NS-1119).
  for (const file of only) {
    const text = await Bun.file(join(root, file)).text().catch(() => "");
    const column = parseRegister(text, file).length ? undefined : otherIdColumn(text);
    if (column) throw new Error(noIdColumn(file, column));
  }
  if (only.length) choose(d, only);
  // Without a map a promise written where the README says would be read by nothing, and hs verify would pass (NS-1098).
  // A list that names areas is its own map until someone writes one. One that names none (NS-1120: a table as much as boxes) gets the page.
  const chosen = (d.candidates ?? []).filter((c) => c.chosen);
  const map = !d.atlas && !d.controlPlane && (chosen.length ? !chosen.some((c) => c.areas) : !d.register && !d.registers?.length);
  const text = `${propose(d, all).trimEnd()}\n${map ? `\n# what the product does, and the test that proves each promise\n[atlas]\nsource = ${str(MAP)}\n` : ""}`;
  if (json) {
    const { proposed, found } = supportPlan(d, all);
    console.log(JSON.stringify({ support: { proposed, found_not_proposed: found.map((f) => ({ name: f.name, from: f.from })) }, haystack: text }, null, 2));
    return 0;
  }
  const wire = await wiring(root, d, { wireTest });
  const target = Bun.file(join(root, ".haystack"));
  const exists = await target.exists();
  if (apply && d.controlPlane && !only.length) {
    // NS-355: a repository with its own control plane is adopted through a provider, never by guessed tables.
    console.log(text);
    console.log(`wrote nothing: this repository has its own control plane. hs adopt provider${d.controlPlane.verify ? ` --oracle ${JSON.stringify(d.controlPlane.verify)}` : ""} plans the .haystack (hs init --register PATH reads a table anyway)`);
    return 0;
  }
  if (!apply) {
    // What each task may do was worked out from its text: that stands in the file, for whoever reviews it, and is not the first thing to read (NS-1103).
    const guessed = /^(permissions_(inferred|why)|effects(_inferred|_why)?) = /;
    const lines = text.split("\n");
    const left = lines.filter((l) => guessed.test(l)).length;
    const short = `${lines.filter((l) => !guessed.test(l)).join("\n")}${left ? `\n# (${left} more lines say how hs came to what each task may do: they are in the file)\n` : ""}`;
    console.log(`${!exists && !d.controlPlane ? `${inShort(root, d, wire, map)}\n` : ""}${all ? text : short}`);
    if (wire.packageJson || wire.workflow || wire.tasks || wire.proposed) {
      console.log("# Wire it into what this repository already runs:");
      for (const s of wire.proposed ?? []) console.log(`#   proposed, not written: ${s}`);
      for (const s of wire.packageJson?.says ?? []) console.log(`#   package.json: ${s}`);
      for (const s of wire.tasks?.says ?? []) console.log(`#   ${wire.tasks!.path}: ${s}`);
      if (wire.workflow) console.log(`#   ${wire.workflow.path}: on each pull request and push to ${wire.workflow.trunk}, install hs and run hs verify; on a pull request, comment touched pins and ratchet deltas`);
      console.log("");
    }
    console.log(`${exists ? "dry run: .haystack exists and will be left alone" : "dry run: --apply writes .haystack"}${wire.packageJson || wire.workflow || wire.tasks ? ", and the wiring above" : ""}`);
    return 0;
  }
  if (!exists) {
    await Bun.write(target, text);
    const starts = map && !(await Bun.file(join(root, MAP)).exists());
    if (starts) await Bun.write(join(root, MAP), NEW_MAP);
    console.log([`wrote .haystack${starts ? `\nwrote ${MAP}: where a promise is tied to the test that proves it` : ""}`, ...passedOver(d).map(([k, v]) => `${k}: ${v}`)].join("\n"));
  } else console.log(".haystack exists; left alone");
  if (wire.packageJson) {
    await Bun.write(join(root, wire.packageJson.path), wire.packageJson.next);
    console.log(`package.json: ${wire.packageJson.says.join("; ")}`);
  }
  for (const s of wire.proposed ?? []) console.log(`proposed, not written: ${s}`);
  if (wire.tasks) {
    await Bun.write(join(root, wire.tasks.path), wire.tasks.next);
    console.log(`${wire.tasks.path}: ${wire.tasks.says.join("; ")}`);
  }
  if (wire.workflow) {
    await Bun.write(join(root, wire.workflow.path), wire.workflow.text);
    console.log(`wrote ${wire.workflow.path}: hs verify on each pull request and push to ${wire.workflow.trunk}`);
  }
  // What a newcomer does next (a cold test found newcomers stopped here without ever seeing readiness).
  console.log("\nnext: commit these, then run hs: it says where things stand");
  return 0;
}

/**
 * A GitHub Actions workflow that gates each pull request and each push to `trunk`, and keeps one comment current on a pull request. `pin` installs that exact revision of hs (NS-273: a
 * required gate needs a pinned tool). `land` names the declared landing gate, so CI refuses what `hs land` would (NS-27); without one it is verify.
 */
export function workflow(hs: string, pin?: string, manager: string | null = "bun", land?: string, trunk = "main"): string {
  // The repository's own dependencies, its own way: hs itself needs only Bun (NS-289: a Python repository has no bun.lock).
  const deps: Record<string, string> = { bun: "bun install --frozen-lockfile", npm: "npm ci", pnpm: "npx pnpm install --frozen-lockfile", yarn: "npx yarn install --frozen-lockfile" };
  const depStep = manager && deps[manager] ? `      - run: ${deps[manager]}\n` : "";
  const install = pin
    ? `      - run: bun install --global github:jweissman/needlestack#${pin}   # hs, pinned (hs --version)\n`
    : "      - run: bun install --global github:jweissman/needlestack   # pin one with #REVISION (hs --version)\n";
  const step = land
    ? `      # What \`hs land\` requires, so a green pull request is one that can land.\n      - name: the land gate\n        run: ${hs} gate ${land} --pure`
    : `      - name: verify\n        run: ${hs} verify --pure`;
  return `# Haystack: the ${land ? "land" : "verify"} gate, and a pull request comment with touched pins,
# ratchet deltas and register items. Written by \`${hs} ci --workflow --apply\`.
name: haystack
on:
  push:
    branches: [${/^[\w./-]+$/.test(trunk) ? trunk : str(trunk)}]
  pull_request:
permissions:
  contents: read
  pull-requests: write
jobs:
  haystack:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: oven-sh/setup-bun@v2
${depStep}${hs === "hs" ? install : ""}${step}
      - name: report
        if: always() && github.event_name == 'pull_request'
        run: ${hs} ci --base origin/\${{ github.base_ref }} > haystack-ci.md || true
      - name: comment
        if: always() && github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository
        env:
          GH_TOKEN: \${{ github.token }}
        run: gh pr comment \${{ github.event.pull_request.number }} --body-file haystack-ci.md --edit-last || gh pr comment \${{ github.event.pull_request.number }} --body-file haystack-ci.md
`;
}
