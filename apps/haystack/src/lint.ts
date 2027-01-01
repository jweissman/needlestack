// hs lint: can every downstream tool read the register (and the atlas)?
// Errors break something — a reader, the plan, the punchlist, a gate.
// Warnings are things a tool will silently ignore or guess about.

import configKeys from "../../../packages/protocol/src/config-keys.json";
import { EFFECTS, commandForm, commandText, type CacheRule, type Command, landPublishProblem, mergeRuleFault, type HaystackConfig, type LintIssue } from "../../../packages/protocol/src/index.ts";
import { discoverScripts, isBuiltin, supportDir } from "./support-scripts.ts";
import { effectsUncovered } from "./capabilities.ts";
import { allCapabilities, parseAtlas, placer, type Atlas } from "./atlas.ts";
import { baseFields, epicMembership, uncoveredText } from "./epics.ts";
import { initiativeProblems } from "./initiatives.ts";
import { judgeIdentities, type Identities } from "./identities.ts";
import { atlasPins, checkAtlasPins, misnamed } from "./pins.ts";
import { declared, gateProblems, goneBaseline, mapUnread, registerNames, requirementFault, shapeProblems } from "./requirements.ts";
import { closesSay, closesSayProblem, saysBoth } from "./close-note.ts";
import { currentSprint } from "./sprint-file.ts";
import { aliasProblems } from "./aliases.ts";
import { within, statesOf } from "./register-words.ts";
import { itemSelector, isDelivered } from "./register-item.ts";
import { expandSources, providerRows, type Provided, type RegisterRow } from "./register.ts";
import { cutOff, KNOWN_COLUMNS, normalize, parseRegister, tables } from "./register-parse.ts";
import { mistakenDirection, noBaseline, ttlMs } from "./measure.ts";
import { matchesNothing } from "./boundaries.ts";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export interface LintResult {
  errors: LintIssue[];
  warnings: LintIssue[];
  checked: { sources: string[]; tables: number; rows: number; atlas: string | null };
  /** The IDs written now, when `[register] census` is set (NS-391): what `hs ratchets --update` records. */
  identities?: Identities;
}

/** A built-in that reads a support task of its own name from its own table ([land] support = "land") does not shadow it. */
function builtinConsumes(config: HaystackConfig, name: string): boolean {
  if (name === "check") return true; // hs check runs the repository's own check task as one of its parts (NS-833)
  if (name !== "land") return false;
  const l = config.land;
  return [l?.support, l?.queue_support, l?.offload, l?.trunk_status, l?.ci_status].includes(name);
}

const SEVERITY = /^(S[0-3]|critical|major|minor|trivial|blocker|high|medium|low|\d+(\.\d+)?)$/i;
const IMPACT = /^(high|medium|med|low|\d+(\.\d+)?)$/i;
const PRIORITY = /^P[0-3]$/;

type Keys = true | { [key: string]: Keys };
const KNOWN = configKeys as Keys;

/** The keys of a configuration that no type of it has, in order of their tables; what is under one is not looked at. */
function unknownKeys(value: unknown, keys: Keys, at: string[] = []): { table: string; key: string; known: string[] }[] {
  if (keys === true || typeof value !== "object" || value === null || Array.isArray(value)) return [];
  return Object.entries(value).flatMap(([key, under]) => {
    const next = Object.hasOwn(keys, key) ? keys[key]! : keys["*"];
    if (next !== undefined) return unknownKeys(under, next, [...at, key]);
    return under === undefined ? [] : [{ table: at.join("."), key, known: at.length ? Object.keys(keys) : [] }];
  });
}

type Add = (level: LintIssue["level"], where: string, rule: string, message: string) => void;
type Items = ReturnType<typeof normalize>["items"];

/** The settings themselves: keys, baselines, [land], [adopt] and [plan]. */
function lintSettings(config: HaystackConfig, add: Add): void {
  // A verify gate written by hand replaces the default, boundaries included: say so when it drops declared ones.
  const verifyGate = config.gate?.verify?.requires;
  if (verifyGate && config.boundary && Object.keys(config.boundary).length && !verifyGate.some((r) => /^boundar(y|ies)\b/.test(r.trim())))
    add("warning", ".haystack [gate.verify]", "verify-drops-boundaries", `[gate.verify] replaces the default verify and does not require boundaries; add "boundaries" so ${Object.keys(config.boundary).join(", ")} stay checked`);
  // NS-708: a key hs does not read changes nothing, and the check it was meant for passes without a word.
  for (const u of unknownKeys(config, KNOWN)) add("warning", `.haystack${u.table ? ` [${u.table}]` : ""}`, "unknown-key", `${u.key} is not read by hs, so it changes nothing; ${u.known.length ? `keys here: ${u.known.join(", ")}` : "there is no such table"}`);
  for (const [name, r] of Object.entries(config.ratchet ?? {})) if (r.baseline !== undefined && typeof r.baseline !== "string") add("error", `.haystack [ratchet.${name}]`, "ratchet-baseline", `ratchet ${name}: baseline is the file its held value is kept in, not ${JSON.stringify(r.baseline)}`);
  // NS-490: [land] publish names a step (only "push"), never a command.
  const landProblem = landPublishProblem(config.land);
  if (landProblem) add("error", ".haystack [land]", "land-publish", landProblem);
  // NS-476: [adopt] link is a list of repository-relative paths, setup one declared command; a typo is an error here, not a surprise in a worktree.
  const link: unknown = config.adopt?.link;
  if (link !== undefined && (!Array.isArray(link) || link.some((p) => typeof p !== "string" || !p.trim() || p.startsWith("/") || /^[A-Za-z]:/.test(p) || p.split("/").includes(".."))))
    add("error", ".haystack [adopt]", "adopt-link", 'link must be a list of paths inside the repository, relative to its root (e.g. link = ["node_modules"]): no absolute path, no ..');
  const urgent: unknown = config.plan?.urgent;
  if (urgent !== undefined && (!Array.isArray(urgent) || urgent.some((w) => typeof w !== "string" || !w.trim()))) add("error", ".haystack [plan]", "plan-urgent", 'urgent must be a list of non-empty phrases (e.g. urgent = ["softlock", "lost state"])');
  const setup: unknown = config.adopt?.setup;
  if (setup !== undefined && (typeof setup !== "string" || !setup.trim())) add("error", ".haystack [adopt]", "adopt-setup", 'setup must be one command (e.g. setup = "bun install --frozen-lockfile"), run in each throwaway worktree');
  // NS-625 / NS-628: [adopt.mutations.missing_KIND] is a command, or a table with `declared` (a locator or line; json = true) and `stricter` (why hs holds a census the native gate does not).
  for (const [key, spec] of Object.entries(config.adopt?.mutations ?? {})) {
    const where = `.haystack [adopt.mutations.${key}]`;
    if (!/^missing_(item|pin|capability)$/.test(key)) add("error", where, "adopt-mutations", "the mutation kinds are missing_item, missing_pin and missing_capability");
    else if (typeof spec === "object" && spec) {
      if (spec.stricter !== undefined && (typeof spec.stricter !== "string" || !spec.stricter.trim())) add("error", where, "adopt-stricter", 'stricter must say why in words (stricter = "hs holds the census of authored scenario ids; the native gate never did")');
      if (spec.declared?.json !== undefined && typeof spec.declared.json !== "boolean") add("error", where, "adopt-json", "declared json must be true or false");
    }
  }
}

/** Support tasks and the other declared commands, merge and cache rules, measure times. */
function lintCommands(config: HaystackConfig, add: Add): void {
  // NS-367: a support task with no permissions key is unknown to agents and MCP, never granted everything.
  for (const [name, task] of Object.entries(config.support ?? {}))
    if (task.alone !== undefined && !config.support?.[task.alone]) add("error", `.haystack [support.${name}]`, "support-alone", `support task ${name} runs a failed file alone with ${task.alone}, which is not a declared support task`);
  for (const [name, task] of Object.entries(config.support ?? {}))
    if (task.permissions === undefined) add("warning", `.haystack [support.${name}]`, "support-permissions", `support task ${name} declares no permissions: agents and MCP cannot run it; add permissions = [...]`);
  // NS-299: a command with shell syntax says so (shell = true) or becomes an argv array. Undeclared still runs through the shell for now.
  for (const [table, entries] of [["support", config.support], ["pin", config.pin], ["measure", config.measure], ["ratchet", config.ratchet]] as const)
    for (const [name, def] of Object.entries((entries ?? {}) as Record<string, { command?: Command; shell?: boolean }>)) {
      if (def.command === undefined || def.shell === true) continue;
      const f = commandForm(def.command, def.shell);
      if (f.form === "shell") add("warning", `.haystack [${table}.${name}]`, "command-shell-undeclared", `[${table}.${name}] command uses shell syntax (pipes, redirects, quotes, $ or similar) but does not say so: add shell = true to [${table}.${name}], or write command as an argv array`);
    }
  for (const [pattern, rule] of Object.entries(config.land?.merge ?? {})) {
    const fault = mergeRuleFault(pattern, rule);
    if (fault) add("error", ".haystack [land.merge]", "land-merge-rule", `[land.merge] ${fault}`);
  }
  // NS-298: a cache rule that says nothing hs can use is an error, never a result silently kept or silently run again.
  for (const table of ["pin", "ratchet", "measure", "provider", "support"] as const)
    for (const [name, check] of Object.entries(config[table] ?? {}) as [string, CacheRule & { inputs?: unknown; cache_inputs?: string[] }][]) {
      const bad = (message: string) => add("error", `.haystack [${table}.${name}]`, "cache-rule", message);
      const files = table === "support" ? check.cache_inputs?.length : Array.isArray(check.inputs) && check.inputs.length;
      if (check.cache_ttl !== undefined && ttlMs(String(check.cache_ttl)) === undefined) bad(`cache_ttl "${check.cache_ttl}" is not a length of time: a number and s, m, h or d, as "10m"`);
      if (check.cache_env !== undefined && !(Array.isArray(check.cache_env) && check.cache_env.every((k) => typeof k === "string"))) bad("cache_env is a list of environment variable names");
      if (!files && table === "support" && (check.cache_env || check.cache_ttl)) bad("a support task is reused only by the files it reads: declare cache_inputs beside cache_env or cache_ttl");
      else if (!files && check.cache_env && !check.cache_ttl) bad("cache_env alone keeps nothing: declare inputs (the files the command reads) or cache_ttl beside it");
    }
  // NS-795: a time that cannot be read would call every reading unknown, and say so nowhere near its cause.
  for (const [name, m] of Object.entries(config.measure ?? {})) {
    if (m.observed !== undefined && !/^[^#]+#[^#]+$/.test(String(m.observed))) add("error", `.haystack [measure.${name}]`, "measure-observed", `observed = ${JSON.stringify(m.observed)} is not "FILE#KEY": a JSON file, and the key in it that holds a time`);
    if (m.stale_after !== undefined && ttlMs(String(m.stale_after)) === undefined) add("error", `.haystack [measure.${name}]`, "measure-stale-after", `stale_after "${m.stale_after}" is not a length of time: a number and s, m, h or d, as "36h"`);
  }
  // NS-541: [landing.external] command is run like any other declared command.
  const ext = config.landing?.external;
  if (ext?.command !== undefined && ext.shell !== true && commandForm(ext.command, ext.shell).form === "shell")
    add("warning", ".haystack [landing.external]", "command-shell-undeclared", "[landing.external] command uses shell syntax but does not say so: add shell = true, or write command as an argv array");
}

/** What `hs NAME` would run, the effects a support task declares, and [sprint.retro] release. */
function lintTasks(root: string, config: HaystackConfig, add: Add): void {
  // NS-328: a support task or script that shares a built-in command's name is shadowed for `hs NAME` (`hs support NAME` still runs it); a script/ executable without '# hs:' is not a task.
  for (const [name, task] of Object.entries(config.support ?? {}))
    if (isBuiltin(name) && !builtinConsumes(config, name)) add("warning", task.script ?? `.haystack [support.${name}]`, "support-name-collision", `${task.script ? `script ${task.script}` : `support task ${name}`} has the name of the built-in command ${name}: hs ${name} runs the built-in; run the task as hs support ${name}`);
  // A script some [support.*] table already runs is described by that table.
  const scripts = discoverScripts(root, supportDir(config));
  const commands = Object.values(config.support ?? {}).map((t) => commandText(t.command ?? "").replace(/^exec\s+/, ""));
  const runs = (path: string) => commands.some((c) => c.split(/[\s"'`;&|()]+/).some((w) => w.replace(/^\.\//, "") === path));
  const undescribed = scripts.undescribed.filter((p) => !runs(p));
  if (undescribed.length) add("warning", `${scripts.dir}/`, "support-script-undescribed", `${undescribed.length} executable${undescribed.length > 1 ? "s" : ""} in ${scripts.dir}/ without a '# hs: DESCRIPTION' line near the top, so not support tasks: ${undescribed.join(", ")}`);
  // NS-360: effects come from one vocabulary; a typo is an error, and effects beyond the declared permissions are said.
  for (const [name, task] of Object.entries(config.support ?? {})) {
    if (task.effects === undefined) continue;
    const bad = task.effects.filter((e) => !(EFFECTS as readonly string[]).includes(e));
    if (bad.length) add("error", `.haystack [support.${name}]`, "support-effects", `support task ${name} declares unknown effect${bad.length > 1 ? "s" : ""} ${bad.join(", ")}; the vocabulary is ${EFFECTS.join(", ")}`);
    else if (task.permissions && !task.permissions.includes("unknown")) {
      const beyond = effectsUncovered(task.effects, task.permissions);
      if (beyond.length) add("warning", `.haystack [support.${name}]`, "support-effects-exceed", `support task ${name} declares effects ${beyond.join(", ")} that its permissions ${task.permissions.join(", ")} do not cover; a grant that covers its permissions still refuses it`);
    }
  }
  // NS-475: [sprint.retro] release is "required" or "optional".
  const rel = config.sprint?.retro?.release as unknown;
  if (rel !== undefined && rel !== "required" && rel !== "optional") add("error", ".haystack [sprint.retro]", "sprint-retro-release", `[sprint.retro] release = ${JSON.stringify(rel)}: expected "required" or "optional"`);
}

/** A ratchet's pattern has exactly one capture group, the number. */
function oneGroup(pattern: string, named: string, kind: string, ratchet: string, where: string, add: Add): void {
  try {
    const groups = new RegExp(`${pattern}|`).exec("")!.length - 1;
    if (groups !== 1) add("error", where, "ratchet-pattern", `ratchet ${ratchet}: ${named} needs exactly one capture group (it has ${groups})`);
  } catch (e) {
    add("error", where, "ratchet-pattern", `ratchet ${ratchet}: ${kind} is not a regular expression (${(e as Error).message})`);
  }
}

function lintRatchetReaders(root: string, config: HaystackConfig, add: Add): void {
  // NS-927: a ratchet with a word that is no direction, or nothing to be held against, judges nothing.
  for (const [name, r] of Object.entries(config.ratchet ?? {})) {
    const [wrong, unheld] = [mistakenDirection(r), noBaseline(name, r)];
    if (wrong !== undefined) add("error", `.haystack [ratchet.${name}]`, "ratchet-compare", `ratchet ${name}: "${wrong}" is no direction: it is "nonincreasing" or "nondecreasing"`);
    if (unheld) add("error", `.haystack [ratchet.${name}]`, "ratchet-baseline", `ratchet ${name}: ${unheld}`);
    const gone = unheld || r.source ? undefined : goneBaseline(root, name, r.baseline);
    if (gone) add("warning", `.haystack [ratchet.${name}]`, "ratchet-baseline", `ratchet ${name}: ${gone}`);
  }
  // NS-450: a ratchet that reads a support task names a task that exists and a pattern with one capture group.
  for (const [name, r] of Object.entries(config.ratchet ?? {})) {
    if (r.from === undefined && r.pattern === undefined) continue;
    const where = `.haystack [ratchet.${name}]`;
    if (r.from === undefined) add("error", where, "ratchet-from", `ratchet ${name} has a pattern but no from (the support task whose output it reads)`);
    else if (!config.support?.[r.from.replace(/^repo:/, "")]) add("error", where, "ratchet-from", `ratchet ${name} reads ${r.from}, which is not a declared support task`);
    else if (r.command || r.source) add("error", where, "ratchet-from", `ratchet ${name} has from and a ${r.command ? "command" : "source"}: it reads the task's output, or runs its own command, not both`);
    for (const extra of r.plus ?? []) oneGroup(extra, `plus pattern ${extra}`, "plus pattern", name, where, add);
    if (r.pattern === undefined) {
      if (r.from !== undefined) add("error", where, "ratchet-pattern", `ratchet ${name} reads ${r.from} and needs a pattern: a regular expression with one capture group for the number`);
      continue;
    }
    oneGroup(r.pattern, "pattern", "pattern", name, where, add);
  }
}

/** Stream and epic selectors, initiative deltas, and the register's sources and homes. */
function lintDeclarations(config: HaystackConfig, sources: string[], add: Add): void {
  // NS-410: a stream's selector must parse, name only fields items have, and not use `stream`.
  for (const [name, st] of Object.entries(config.stream ?? {})) {
    try {
      itemSelector(st.where ?? "", { inStream: true });
    } catch (e) {
      add("error", `.haystack [stream.${name}]`, "stream-where", (e as Error).message);
    }
  }
  // NS-436: an epic's selector parses, names only fields items have, and does not use `stream` or `epic`.
  for (const [name, e] of Object.entries(config.epic ?? {})) {
    try {
      itemSelector(e.where ?? "", { inEpic: true });
    } catch (err) {
      add("error", `.haystack [epic.${name}]`, "epic-where", (err as Error).message);
    }
  }
  // NS-437: an initiative's delta parses and names a measure or ratchet that exists.
  for (const p of initiativeProblems(config)) add("error", `.haystack [initiative.${p.name}]`, "initiative", p.message);
  const wrong = closesSayProblem(config);
  if (wrong) add("error", ".haystack [register]", "closes-say", wrong);
  if (!sources.length) add("error", ".haystack", "no-sources", "[register] sources is empty; nothing can read a register");

  for (const [kind, home] of Object.entries(config.register?.homes ?? {}))
    if (!sources.includes(home)) add("error", ".haystack [register.homes]", "home-not-source", `homes.${kind} = "${home}" is not one of [register] sources (${sources.join(", ")}); register add would write a file no one reads`);
}

async function providerSource(root: string, config: HaystackConfig, source: string, provided: Provided | undefined, add: Add): Promise<RegisterRow[]> {
  // A provider's items (NS-215): read from its last result; lint checks them with the rest below.
  // A provider named as a source is authority (NS-316): one that is not declared, or gave no items in this
  // command, is an error. Without a snapshot (a read-only view) the last accepted items are read.
  const name = source.slice("provider:".length);
  if (!config.provider?.[name]?.command) {
    add("error", source, "unknown-provider", `no [provider.${name}] with a command in .haystack`);
    return [];
  }
  const got = await providerRows(root, source, provided);
  if (!got) {
    if (provided) {
      // Why, in the run's own words: a gate with no pins requirement shows it nowhere else.
      const why = (await import("./providers.ts")).lastAttempt(root, name)?.faults[0];
      add("error", source, "missing-source", `the provider gave no items${why ? ` (${why})` : ""}; a configured source is required, never read as empty`);
    }
    else {
      // Once a result was accepted, losing it is a storage failure, not a beginning (Kyrie, PR #2).
      const { selectProviders } = await import("./providers.ts");
      const s = selectProviders(root, [name])[0]!;
      if (s.why === "unreadable") add("error", source, "missing-source", `${s.fault}; hs verify runs it again`);
      else add("warning", source, "missing-source", s.why === "faulty" ? `${s.fault}; hs verify runs it again` : "no accepted items yet; hs verify runs the provider and keeps its items");
    }
  }
  return got ?? [];
}

function lintTables(source: string, found: ReturnType<typeof tables>, parsed: RegisterRow[], legal: Set<string>, add: Add): void {
  for (const t of found) {
    const where = `${source}:${t.start + 1}`;
    // The repository's own columns (source, notes, links) are its words and stay unread; only a near miss of a
    // column Haystack reads ("stauts") is worth a word.
    for (const col of t.header) {
      const near = KNOWN_COLUMNS.includes(col) ? undefined : KNOWN_COLUMNS.find((k) => k.length > 3 && within(col, k, k.length >= 6 ? 2 : 1));
      if (near) add("warning", where, "unknown-column", `column "${col}" is not read; did you mean "${near}"?`);
    }
    for (const need of ["what", "state", "pri"]) if (!t.header.some((h) => KNOWN_COLUMNS.includes(h) && (aliasOf(h) === need || (need === "pri" && aliasOf(h) === "severity")))) add("warning", where, "missing-column", `table has no ${need} column`);
  }
  // Id prefixes per table: a stray prefix is usually a typo.
  for (const t of found) {
    const ids = parsed.filter((r) => r.line > t.start + 2 && r.line <= t.end).map((r) => ({ id: r.cells.id ?? "", line: r.line }));
    const prefixes = new Map<string, number>();
    for (const { id } of ids) prefixes.set(prefix(id), (prefixes.get(prefix(id)) ?? 0) + 1);
    const main = [...prefixes].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (prefixes.size > 1 && main)
      for (const { id, line } of ids) if (prefix(id) !== main && !legal.has(prefix(id)) && (prefixes.get(prefix(id)) ?? 0) === 1) add("warning", `${source}:${line}`, "id-prefix", `${id} does not share this table's ${main}- prefix`);
  }
}

/** A file that holds a register and is a letter or two from a source that is not there: beside it, or in a folder named nearly as its own. */
function nearlyNamed(root: string, source: string): string | undefined {
  const near = (dir: string, want: string) => {
    try {
      return readdirSync(join(root, dir)).filter((n) => n !== want && within(n, want, want.length >= 8 ? 2 : 1)).map((n) => join(dir, n));
    } catch {
      return [];
    }
  };
  const [dir, name] = [dirname(source), basename(source)];
  const found = existsSync(join(root, dir)) ? near(dir, name) : near(dirname(dir), basename(dir)).map((d) => join(d, name));
  return found.find((f) => statSync(join(root, f), { throwIfNoEntry: false })?.isFile() && parseRegister(readFileSync(join(root, f), "utf8"), f).length > 0);
}

/**
 * NS-927: a source that names nothing and was never committed. A repository none of whose sources is there yet is a beginning, and so is the file a
 * [register.homes] names for a kind nothing has been filed under. Beside a source that is there, or nearly the name of a register that is, it is wrong.
 */
function lintAbsent(root: string, config: HaystackConfig, source: string, add: Add): void {
  const sources = config.register?.sources ?? [];
  const there = (s: string) => s.startsWith("provider:") || expandSources(root, [s]).some((f) => existsSync(join(root, f)));
  const glob = /[*?[{]/.test(source);
  const near = glob ? undefined : nearlyNamed(root, source);
  const others = !Object.values(config.register?.homes ?? {}).includes(source) && sources.some((s) => s !== source && there(s));
  const nothing = glob ? `[register] sources names ${source}, which matches no file` : `[register] sources names ${source}, which is not there`;
  if (near || others) add("error", source, "missing-source", `${nothing}, so nothing is read from it${near ? `; did you mean ${near}?` : ""}`);
  else add("warning", source, "missing-source", glob ? `${nothing} yet` : `no register here yet; hs register add --id ID --what "…" --apply starts it`);
}

/** Every source's rows, and what is wrong with a source or its tables. */
async function readSources(root: string, config: HaystackConfig, sources: string[], provided: Provided | undefined, add: Add): Promise<{ rows: RegisterRow[]; tableCount: number }> {
  const legal = new Set(config.register?.prefixes ?? []);
  const rows: RegisterRow[] = [];
  let tableCount = 0;
  // A pattern that matches no file is gone from the expansion, so it is named here or nowhere.
  for (const source of sources) if (!source.startsWith("provider:") && !expandSources(root, [source]).length) lintAbsent(root, config, source, add);
  for (const source of expandSources(root, sources)) {
    if (source.startsWith("provider:")) {
      rows.push(...(await providerSource(root, config, source, provided, add)));
      continue;
    }
    const file = Bun.file(`${root}/${source}`);
    if (!(await file.exists())) {
      // Once committed, gone is a loss, not a beginning (NS-390): moved or deleted, nothing reads it.
      const { lostAt } = await import("./lost.ts");
      const lost = lostAt(root, source);
      if (lost) add("error", source, "missing-source", `${source} was committed (last at ${lost}) and is gone; restore it (git checkout ${lost} -- ${source}) or point [register] sources at its new path`);
      // Never committed: a beginning, not a fault: the first `hs register add` writes it. Unless the name is wrong.
      else lintAbsent(root, config, source, add);
      continue;
    }
    const text = await file.text();
    const found = tables(text);
    tableCount += found.length;
    // Tables, checklists, a heading per issue or front matter all count (NS-218); a file with none reads as nothing.
    if (!found.length && !parseRegister(text, source).length) add("error", source, "no-tables", "no register here: no table with an `id` column, no `- [ ] ID` checklist, no `### ID` heading with a status, no front matter with an id");
    const parsed = parseRegister(text, source);
    rows.push(...parsed);
    lintTables(source, found, parsed, legal, add);
    for (const cut of cutOff(text, source)) {
      const [, where, what] = /^(.*?:\d+): (.*)$/.exec(cut)!;
      add("error", where!, "structure", what!);
    }
  }
  return { rows, tableCount };
}

/** The items as normalized: what the normalizer refuses, epic coverage, then each item. */
function lintItems(config: HaystackConfig, items: Items, faults: string[], issues: LintIssue[], add: Add): void {
  for (const f of faults) {
    const m = /^(\S+:\d+): (.*)$/.exec(f);
    add("error", m?.[1] ?? "register", "structure", m?.[2] ?? f);
  }
  // NS-436: once any epic is declared, work in no epic is one warning, so coverage can be driven to zero.
  if (Object.keys(config.epic ?? {}).length && !issues.some((x) => x.rule === "epic-where")) {
    const member = epicMembership(config, (i) => baseFields(i, config.health));
    const text = uncoveredText(items.filter((i) => i.kind !== "initiative" && !member(i).length).map((i) => i.id));
    if (text) add("warning", ".haystack [epic.*]", "epic-uncovered", text);
  }
  const states = statesOf(config.register);
  for (const i of items) {
    const where = `${i.source}:${i.line}`;
    if (!i.what.trim()) add("error", where, "empty-what", `${i.id} says nothing about what it is`);
    if (!i.state) add("error", where, "missing-state", `${i.id} has no state (expected ${states.join(", ")})`);
    if (i.severity && !SEVERITY.test(i.severity)) add("error", where, "severity", `${i.id} severity "${i.severity}" is not S0–S3, critical/major/minor/trivial or a number`);
    if (i.impact && !IMPACT.test(i.impact)) add("error", where, "impact", `${i.id} impact "${i.impact}" is not high/medium/low or a number`);
    if (i.state !== "closed" && i.kind !== "initiative" && !i.pri) add("warning", where, "missing-priority", `${i.id} is open with no priority; punchlist and plan rank it last`);
    // History keeps the priorities of its day; only an item still to do is ranked by its priority.
    if (i.pri && i.state !== "closed" && !PRIORITY.test(i.pri)) add("warning", where, "priority-format", `${i.id} priority "${i.pri}" is not P0–P3; it is ranked as unknown`);
    if (i.kind === "initiative" && i.initiative) add("warning", where, "nested-initiative", `${i.id} is an initiative inside ${i.initiative}; initiatives do not nest`);
    if (i.kind === "initiative" && i.capability) add("warning", where, "initiative-capability", `${i.id} is an initiative with a capability; the atlas ignores initiatives`);
  }
}

/** NS-953: an item of the running sprint that was closed as delivered, and whose row does not say what shows it and what was left. */
function lintCloses(root: string, config: HaystackConfig, items: Items, rows: RegisterRow[], add: Add): void {
  if (closesSayProblem(config) || !closesSay(root, config)) return;
  const listed = new Set(currentSprint(root, config)!.streams.flatMap((s) => s.ids));
  const written = new Map(rows.map((r) => [`${r.source}:${r.line}`, r]));
  for (const i of items.filter((x) => listed.has(x.id) && isDelivered(x) && !x.source.startsWith("provider:"))) {
    const where = `${i.source}:${i.line}`;
    const row = written.get(where);
    // A checklist line has only a box: it has nowhere to say it.
    if (!row || row.shape === "checklist") continue;
    const cell = Object.entries(row.cells).find(([name]) => aliasOf(name) === "state")?.[1] ?? "";
    if (!saysBoth(cell)) add("warning", where, "unshown-close", `${i.id} is closed, and its row does not say what shows it and what was left: hs set ${i.id} --state closed --shown "…" --left none --apply`);
  }
}

/** The atlas: it must be there and parse, and register capabilities should be on it. Null when there is none to read. */
/** Promises in a file that looks like the feature map and is not declared: they would be broken, and hs verify would pass (NS-1098). */
async function unreadMap(root: string, add: Add): Promise<void> {
  for (const path of MAPS) {
    const file = Bun.file(`${root}/${path}`);
    if (!(await file.exists())) continue;
    const pins = (await file.text()).match(/^\s*[-*] pin: .+(→|->)/gm)?.length ?? 0; // as written: one badly placed is read by nothing either
    if (pins) add("error", path, "unread-map", `nothing reads the ${pins === 1 ? "promise" : `${pins} promises`} written here: add [atlas] source = "${path}" to .haystack`);
  }
}
/** Where a map is written by hand; also in crates/hsr/src/lint.rs, which leaves such a repository to this one. */
const MAPS = ["docs/atlas.md", "doc/atlas.md", "atlas.md"];

async function lintAtlas(root: string, config: HaystackConfig, atlasSource: string, snapshot: Atlas | undefined, items: Items, sources: string[], add: Add): Promise<Atlas | null> {
  const file = Bun.file(`${root}/${atlasSource}`);
  // A provider's map (NS-317): this command's when lint runs in one, else the last accepted. An empty one is an
  // error in a command (the provider is required) and a warning before it has ever run.
  const fromProvider = atlasSource.startsWith("provider:");
  if (fromProvider && !config.provider?.[atlasSource.slice("provider:".length)]?.command) return add("error", atlasSource, "unknown-provider", `no [provider.${atlasSource.slice("provider:".length)}] with a command in .haystack`), null;
  if (!fromProvider && !(await file.exists())) return add("error", atlasSource, "missing-atlas", "[atlas] source does not exist"), null;
  const parsed = fromProvider
    ? { atlas: snapshot ?? (await (await import("./facts.ts")).readAtlas(root, config, [])).atlas, issues: [] as { line: number; message: string }[] }
    : parseAtlas(await file.text(), atlasSource);
  const atlas = parsed.atlas;
  if (fromProvider && !atlas.roots.length) add(snapshot ? "error" : "warning", atlasSource, "missing-atlas", snapshot ? "the provider gave no capabilities; a configured atlas is required, never read as empty" : "no accepted capabilities yet; hs verify runs the provider");
  for (const p of parsed.issues) add(/jumps/.test(p.message) ? "warning" : "error", `${atlasSource}:${p.line}`, "atlas", p.message);
  // A capability, a node's key, or an [atlas] alias for one of them.
  const aliases = config.atlas?.aliases ?? {};
  const place = placer(atlas, aliases);
  for (const [name, to] of Object.entries(aliases))
    if (!place(to)) add("warning", ".haystack", "alias", `[atlas] aliases: ${name} points at "${to}", which is no capability, node key or path in the atlas`);
  const unmapped = new Map<string, string[]>();
  for (const i of items)
    if (i.kind !== "initiative" && i.capability && !place(i.capability)) unmapped.set(i.capability, [...(unmapped.get(i.capability) ?? []), i.id]);
  for (const [cap, ids] of unmapped)
    add("warning", atlasSource, "unmapped-capability", `capability "${cap}" (${ids.slice(0, 8).join(" ")}${ids.length > 8 ? ` and ${ids.length - 8} more` : ""}) is not in the atlas; a broad family can be a heading's key (### Heading \`${cap}\`) or an [atlas] alias`);
  const without = items.filter((i) => i.kind !== "initiative" && i.state !== "closed" && !i.capability);
  if (without.length) add("warning", sources[0] ?? "register", "no-capability", `${without.length} open item(s) have no capability and cannot be placed: ${without.map((i) => i.id).slice(0, 8).join(" ")}`);
  return atlas;
}

async function lintPinNames(root: string, atlas: Atlas, atlasSource: string | null, add: Add): Promise<void> {
  // NS-458: a pin whose proof names a test its file does not declare cannot hold. The usual cause is a name with ; ( ) or ›
  // written without backticks, which the pin parser cuts short; say so here, not only as a failing proof at verify. A warning:
  // the pin's own verdict already fails, so verify counts the fault once (the orchard scene's renamed test is one thing).
  for (const r of await checkAtlasPins(root, atlas, "")) {
    for (const d of r.detail) {
      const m = /^(\S+) declares no test named "(.*)"$/s.exec(d);
      if (!m) continue;
      const odd = /[;()]/.test(m[2]!);
      add("warning", atlasSource ?? "atlas", "pin-test-name", `pin ${r.name}: ${m[1]} declares no test named "${m[2]}"${odd ? "; if the test name has ; or ( ) in it, wrap the name in backticks in the pin so the parser keeps it whole" : ""}`);
    }
  }
  for (const m of await misnamed(root, atlas)) add("warning", atlasSource ?? "atlas", "pin-test-name", `pin ${m.id}: ${m.spec} has no test "${m.test}"; it has "${m.named}"`);
}

function lintCensus(root: string, config: HaystackConfig, items: Items, atlas: Atlas | null, issues: LintIssue[], add: Add): Identities | undefined {
  // NS-391: the census of identities (opt-in): a vanished item, capability or pin is an error, by name.
  const censusPath = config.register?.census;
  if (!censusPath) return undefined;
  const sources = config.register?.sources ?? [];
  const source = config.atlas?.source;
  const atlasFile = source && !source.startsWith("provider:") ? source : undefined;
  const identities: Identities = {
    items: items.map((i) => i.id),
    capabilities: atlas && atlasFile ? [...allCapabilities(atlas).keys()] : [],
    pins: atlas && atlasFile ? atlasPins(atlas).map((p) => p.pin.id) : [],
  };
  // A source that could not be read is already an error above; judging against half a register would only repeat it.
  const unread = issues.some((i) => i.level === "error" && (i.rule === "missing-source" || i.rule === "missing-atlas" || i.rule === "no-tables"));
  const j = judgeIdentities(root, censusPath, identities, { items: sources.join(", "), capabilities: atlasFile, pins: atlasFile });
  if (!unread) for (const m of j.errors) add("error", censusPath, "census", m);
  else if (j.errors.length) add("error", censusPath, "census", "not judged: a source could not be read (see above)");
  for (const m of j.warnings) add("warning", censusPath, "census-new", m);
  return identities;
}

/** With `provided` (the command's snapshot, facts.ts) provider sources read those items, not the last saved ones. Each family of findings is added in the order below, which is the order they are reported in. */
export async function lint(root: string, config: HaystackConfig, provided?: Provided, snapshot?: Atlas): Promise<LintResult> {
  const issues: LintIssue[] = [];
  const add: Add = (level, where, rule, message) => issues.push({ level, where, rule, message });
  lintSettings(config, add);
  // NS-928: a file of the wrong shape is explained, with its unread keys, and nothing more is made of it.
  const shape = shapeProblems(config);
  if (shape.length) {
    for (const p of shape) add("error", p.where, "config-shape", p.message);
    return { errors: issues.filter((i) => i.level === "error"), warnings: issues.filter((i) => i.level === "warning"), checked: { sources: [], tables: 0, rows: 0, atlas: null } };
  }
  lintCommands(config, add);
  lintTasks(root, config, add);
  lintRatchetReaders(root, config, add);
  // NS-327: [alias] words name an hs command, and take no word hs or a support task already uses.
  for (const p of aliasProblems(config)) add("error", `.haystack [alias] ${p.alias}`, "alias", `${p.alias}: ${p.problem}`);
  // NS-370: [assess] lanes and timings must be well formed; a declared timings file that is missing or unreadable is reported.
  issues.push(...(await lintAssess(root, config)));
  const sources = config.register?.sources ?? [];
  lintDeclarations(config, sources, add);
  const { rows, tableCount } = await readSources(root, config, sources, provided, add);
  // Everything the normalizer already refuses: widths, ids, states, kinds, references, cycles.
  const { items, faults } = normalize(rows, config.register);
  lintItems(config, items, faults, issues, add);
  lintCloses(root, config, items, rows, add);
  const atlasSource = config.atlas?.source ?? null;
  if (!atlasSource) await unreadMap(root, add);
  const atlas = atlasSource ? await lintAtlas(root, config, atlasSource, snapshot, items, sources, add) : null;
  // NS-393: every gate requirement resolves (a pin, ratchet, measure, boundary or support task by that name), before any run.
  // NS-945: a name in a register rule that nothing has. Over a register or a map not wholly read, lint says only that it does not know.
  const partial = issues.find((i) => i.rule === "no-tables" || (i.rule === "missing-source" && (i.level === "error" || i.where.startsWith("provider:"))));
  const names = registerNames(config, items, atlas ?? undefined, mapUnread(root, config, atlas) ?? (partial ? `the register was not wholly read (${partial.where})` : undefined));
  const pinIds = atlas ? atlasPins(atlas).map((p) => p.pin.id) : [];
  const level = (cause: "config" | "unread") => (cause === "unread" ? "warning" : "error");
  for (const p of gateProblems(config, pinIds, names)) add(level(p.cause), `.haystack [gate.${p.gate}]`, "gate-requirement", `${p.requirement}: ${p.problem}`);
  if (atlas) await lintPinNames(root, atlas, atlasSource, add);
  // NS-433: the mission register, only when [missions] is declared.
  const missions = await import("./mission-register.ts");
  issues.push(...(await missions.lintMissions(root, config)));
  for (const t of await missions.liveTargets(root, config)) {
    const fault = requirementFault(t.requirement, { ...declared(config, pinIds, names), mission: true });
    if (fault) add(level(fault.cause), t.where, "mission-target", `${t.requirement}: ${fault.problem}`);
  }
  for (const [name, b] of Object.entries(config.boundary ?? {}))
    for (const nothing of await matchesNothing(root, b)) add("error", `.haystack [boundary.${name}]`, "boundary-empty", `boundary ${name}: ${nothing}`);
  const identities = lintCensus(root, config, items, atlas, issues, add);
  return {
    errors: issues.filter((i) => i.level === "error"),
    warnings: issues.filter((i) => i.level === "warning"),
    checked: { sources, tables: tableCount, rows: rows.length, atlas: atlasSource },
    ...(identities ? { identities } : {}),
  };
}

const ALIAS_OF: Record<string, string> = { title: "what", summary: "what", status: "state", priority: "pri", type: "kind", area: "capability", after: "needs", sev: "severity" };
const aliasOf = (h: string) => ALIAS_OF[h] ?? h;
const prefix = (id: string) => /^([A-Za-z]+)[-_]?\d/.exec(id)?.[1] ?? id;

const GROUP = 3;

export function renderLint(r: LintResult): string {
  const out = [
    `LINT  ${r.checked.sources.join(", ") || "no sources"} · ${r.checked.tables} tables · ${r.checked.rows} rows${r.checked.atlas ? ` · atlas ${r.checked.atlas}` : ""} → ${r.errors.length} error${r.errors.length === 1 ? "" : "s"}, ${r.warnings.length} warning${r.warnings.length === 1 ? "" : "s"}`,
  ];
  // Every error is listed. A warning repeated past a few is grouped: the human view says how many and where to see all;
  // JSON and MCP keep every row.
  const line = (i: LintIssue) => `  ${i.level === "error" ? "✗" : "!"} ${i.where.padEnd(24)} ${i.rule.padEnd(20)} ${i.message}`;
  for (const i of r.errors) out.push(line(i));
  const byRule = new Map<string, LintIssue[]>();
  for (const w of r.warnings) byRule.set(w.rule, [...(byRule.get(w.rule) ?? []), w]);
  for (const [rule, ws] of byRule) {
    for (const w of ws.slice(0, ws.length > GROUP ? 2 : GROUP)) out.push(line(w));
    if (ws.length > GROUP) out.push(`  ! ${`… ${ws.length - 2} more`.padEnd(24)} ${rule.padEnd(20)} ${ws.length} in all; hs lint --json lists every one`);
  }
  if (!r.errors.length && !r.warnings.length) out.push("  ✓ every downstream tool can read this register");
  return out.join("\n");
}

async function lintAssess(root: string, config: HaystackConfig): Promise<LintIssue[]> {
  const a = config.assess;
  if (!a) return [];
  const out: LintIssue[] = [];
  const add = (level: LintIssue["level"], rule: string, message: string) => out.push({ level, where: ".haystack [assess]", rule, message });
  for (const k of Object.keys(a)) if (!["timings", "ceiling", "lanes"].includes(k)) add("error", "assess-key", `[assess] ${k} is not a key; the keys are timings, ceiling and lanes`);
  if (a.ceiling !== undefined && !(typeof a.ceiling === "number" && a.ceiling > 0)) add("error", "assess-ceiling", `[assess] ceiling = ${JSON.stringify(a.ceiling)}: expected a number of seconds above 0`);
  if (a.lanes !== undefined && (typeof a.lanes !== "object" || a.lanes === null)) add("error", "assess-lanes", "[assess.lanes] must be a table of glob = \"lane\"");
  else for (const [glob, lane] of Object.entries(a.lanes ?? {})) if (typeof lane !== "string" || !lane.trim()) add("error", "assess-lanes", `[assess.lanes] "${glob}": expected a lane name such as "local" or "ci"`);
  if (a.timings !== undefined) {
    if (typeof a.timings !== "string") add("error", "assess-timings", "[assess] timings: expected a file path");
    else {
      const t = await readTimings(root, a.timings);
      if (t.problem) add("error", "assess-timings", t.problem);
    }
  }
  return out;
}

const KEPT = "test/timings.json";

/** The times kept of the specs: from the file [assess] timings names; where it names none, from test/timings.json, if that is the file bun test --timings keeps (NS-962). */
export async function keptTimes(root: string, named?: string): Promise<{ seconds: Map<string, number>; problem?: string }> {
  if (named) return readTimings(root, named);
  const kept = await Bun.file(`${root}/${KEPT}`).json().catch(() => undefined);
  return typeof kept?.version === "number" && kept.files ? readTimings(root, KEPT) : { seconds: new Map() };
}

/** Reads a timings file: a JSON map of spec path to seconds, or the file bun test --timings keeps. A missing or malformed file is a problem to say, not a crash. */
export async function readTimings(root: string, path: string): Promise<{ seconds: Map<string, number>; problem?: string }> {
  const seconds = new Map<string, number>();
  const file = Bun.file(`${root}/${path}`);
  if (!(await file.exists())) return { seconds, problem: `[assess] timings = "${path}": no such file` };
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch (e) {
    return { seconds, problem: `[assess] timings = "${path}": not JSON (${(e as Error).message})` };
  }
  // bun test --timings writes { "version": 1, "files": { PATH: ms } }.
  const bun = data as { version?: unknown; files?: unknown } | null;
  if (bun && typeof bun.version === "number" && bun.files && typeof bun.files === "object" && !Array.isArray(bun.files))
    data = Object.fromEntries(Object.entries(bun.files).map(([k, v]) => [k, typeof v === "number" ? v / 1000 : v]));
  if (!data || typeof data !== "object" || Array.isArray(data)) return { seconds, problem: `[assess] timings = "${path}": expected a JSON map of spec path to seconds` };
  const bad: string[] = [];
  for (const [k, v] of Object.entries(data)) typeof v === "number" && v >= 0 && Number.isFinite(v) ? seconds.set(k.replace(/^\.\//, ""), v) : bad.push(k);
  return { seconds, ...(bad.length ? { problem: `[assess] timings = "${path}": not seconds for ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? " …" : ""}` } : {}) };
}
