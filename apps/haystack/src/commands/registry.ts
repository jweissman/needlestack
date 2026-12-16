// The command registry (NS-295): every hs command is a plain object with the same metadata, so the CLI, help,
// the steward and the warden read one list instead of each keeping its own. A command says what it is made of:
// `reads` names the kernel operations (docs/haystack/kernel.md) whose answers it composes, and `beyond` names
// what it reads that the kernel does not serve yet. Porcelain with an empty `beyond` could run on any kernel.

import type { RunContext } from "../execute.ts";
import type { Op } from "../kernel.ts";
import { nearest } from "../requirements.ts";
import { GLOBAL_BOOLEAN, type Options } from "./kit.ts";

export const GROUPS = {
  core: "the evidence: the register, the atlas and its pins, ratchets, measures, gates, boundaries",
  workflow: "moving work: notes and triage, the plan, sprints, the board, lanes and landing",
  people: "where things stand, for a person: health, doctor, tutor, recon, the fleet",
  agents: "agents at work: profiles, work, cold tests, the warden and the steward",
  plumbing: "for programs: the kernel, the runner, MCP, capabilities by name",
} as const;
export type Group = keyof typeof GROUPS;

/** What a command does at most. Writes are dry runs unless --apply, whatever the mode. */
export const MODES = {
  show: "reads only",
  check: "reads, runs checks, and exits 1 when one fails",
  plan: "reads; writes only with --apply",
  write: "changes files at once, without a dry run",
  run: "runs a named capability and leaves a receipt",
  dispatch: "starts agents",
  publish: "puts reports on the postbox shelf",
  land: "moves trunk",
  serve: "answers requests until stopped",
} as const;
export type Mode = keyof typeof MODES;

/** One invocation: the words after the command, and the run context, built only when the command asks for it. */
export interface Call {
  root: string;
  o: Options;
  json: boolean;
  /** The word typed: a command's name or one of its aliases. */
  subject: string;
  action?: string;
  name?: string;
  /** The registry itself, for a command that must name other commands (the warden), so it need not import the index. */
  commands: Registry;
  context(): Promise<RunContext>;
}

/**
 * The plumbing contract (NS-335, docs/haystack/plumbing.md): what a script may rely on from `hs NAME --json`.
 * A command that has one is plumbing; the contract test (plumbing.test.ts) runs each against a fixture repository.
 */
export interface Plumbing {
  /** The schema number its --json output carries as a top-level `"schema"`. Bumped only for a breaking reshape. */
  schema: number;
  /** Where it sits: "object" is one JSON document on stdout; "ndjson" is a stream of records whose final line is the receipt, and that line carries it. */
  json: "object" | "ndjson";
  /** Every exit code it may return, and what each means. These appear on its page (hs help NAME). */
  exits: Record<number, string>;
  /** The words after `hs` that the contract test runs (without --json); default: the command's name. */
  probe?: string[];
}

/** The exits of a command that runs checks as a capability and ends with a receipt (verify, gate, ratchets, pins, measure, run). */
export const RECEIPT_EXITS: Record<number, string> = {
  0: "the receipt's status is passed: every check holds",
  1: "the receipt's status is failed, unknown or refused: a check fails, could not be run, or was not allowed to run",
  2: "not a use of the command, or hs itself failed (a message on stderr, no receipt)",
};

export interface Command {
  name: string;
  aliases?: string[];
  group: Group;
  mode: Mode;
  /** Where it sits among its group's commands in help (ascending); commands without one follow, by name. */
  order?: number;
  summary: string;
  /** Its lines in the full help: a synopsis, then what it does (continuation lines are indented). */
  usage: string[];
  /** The kernel operations whose answers it is made of. */
  reads?: Op[];
  /** What it reads that the kernel does not serve: the plumbing's gaps for this command. */
  beyond?: string[];
  /** false: it runs before any .haystack is read (init, ideas). */
  context?: boolean;
  /** An old name, kept working, not listed. */
  hidden?: boolean;
  /** Its flags that take no value (NS-407). The parser runs before the command is known, so it takes the union of every command's. */
  booleans?: string[];
  /** Flags it reads that its usage lines do not show (NS-467). Every flag it accepts is in `usage`, `booleans` or here; any other is refused before it runs. */
  flags?: string[];
  /** Commands to read next, named in its page (`decide` and `decisions` point at each other). */
  see?: string[];
  /** One to three invocations that show it at work, in its page. */
  examples?: string[];
  /** What undoes or leaves it, or why it has no opposite ("none: ..."). Said where an opposite exists or is deliberately absent. */
  antonym?: string;
  /** Present on plumbing commands only: their --json schema number and declared exit codes. */
  plumbing?: Plumbing;
  /** May change or go; not for a required gate. */
  experimental?: boolean;
  /** The exit code, or undefined when the words do not make a use of it (its page is shown, exit 2). */
  run(call: Call): Promise<number | undefined>;
}

export interface Registry {
  all: readonly Command[];
  find(word: string): Command | undefined;
}

/** The registry's order: by group as GROUPS lists them, then `order`, then name. The directory has no order of its own. */
export function ordered(list: readonly Command[]): Command[] {
  const rank = (c: Command) => Object.keys(GROUPS).indexOf(c.group);
  return [...list].sort((a, b) => rank(a) - rank(b) || (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name));
}

/** A registry over a list; a name or alias used twice is a programming error, refused at once. */
export function registry(list: Command[]): Registry {
  const by = new Map<string, Command>();
  for (const c of list)
    for (const w of [c.name, ...(c.aliases ?? [])]) {
      if (by.has(w)) throw new Error(`command word ${w} is taken by ${by.get(w)!.name}`);
      by.set(w, c);
    }
  return { all: list, find: (w) => by.get(w) };
}

/**
 * The synonyms (NS-327): short or old words that mean a long one, in one place, applied once at dispatch so every command
 * takes them alike. Help, pages, examples and docs teach only the long form; the short forms never appear there.
 */
export const SYNONYMS = {
  /** The word after the command: `lane rm X` is `lane remove X`. Applied only where the command's usage has the long form. */
  words: { rm: "remove", ls: "list", new: "add" } as Record<string, string>,
  flags: { match: "grep" } as Record<string, string>,
};

/** Whether a command's usage teaches this word right after its name (`pin add NAME`, `lane list [--json]`, `x a|add NAME`). */
export function takesWord(c: Command, word: string): boolean {
  return c.usage.some((l) => !l.startsWith(" ") && new RegExp(`^${c.name}\\s+(?:[\\w-]+\\|)*${word}\\b`).test(l));
}

/** The options as the command should read them: the synonym words and flags replaced by their long forms. */
export function applySynonyms(c: Command, o: Options): Options {
  let { words, flags, values } = o;
  const long = SYNONYMS.words[words[1] ?? ""];
  if (long && takesWord(c, long)) words = [words[0]!, long, ...words.slice(2)];
  if (acceptedFlags(c).has("grep"))
    for (const [short, to] of Object.entries(SYNONYMS.flags)) {
      if (values.has(short)) {
        values = new Map(values);
        if (!values.has(to)) values.set(to, values.get(short)!);
        values.delete(short);
      }
      if (flags.has(short)) {
        flags = new Set(flags);
        flags.delete(short);
        flags.add(to);
      }
    }
  return { words, flags, values };
}

/** Every flag some command declares as boolean: what the parser is given (kit.ts adds the global ones). */
export function booleanFlags(r: Registry): Set<string> {
  return new Set(r.all.flatMap((c) => c.booleans ?? []));
}

/** Flags every command accepts: the parser's globals, `--root` (read before the command is known) and `--input` (any command that runs a capability). */
const GLOBAL_FLAGS = ["root", "input"];

/** Every flag a command accepts (NS-467): the global ones, its declared booleans and extras, and each `--flag` its usage lines show. */
export function acceptedFlags(c: Command): Set<string> {
  const shown = c.usage.flatMap((l) => [...l.matchAll(/--([a-z][a-z0-9-]*)/g)].map((m) => m[1]!));
  return new Set([...GLOBAL_BOOLEAN, ...GLOBAL_FLAGS, ...(c.booleans ?? []), ...(c.flags ?? []), ...shown]);
}

/** The refusal for the first flag in `o` that `c` does not take, naming the nearest it does; undefined when every flag is known. */
export function unknownFlag(c: Command, o: Options): string | undefined {
  const known = acceptedFlags(c);
  const bad = [...o.flags, ...o.values.keys()].find((k) => !known.has(k));
  if (bad === undefined) return undefined;
  const near = nearest(bad, [...known]);
  return `hs: ${c.name} does not take --${bad}${near ? ` (did you mean --${near}?)` : ""}`;
}

/**
 * Whether these words only read (local evidence aside: readings and receipts under the git directory): a show or
 * check command, or a plan command without --apply. The steward's read grant reaches only these.
 */
export function readsOnly(c: Command, argv: string[]): boolean {
  return c.mode === "show" || c.mode === "check" || (c.mode === "plan" && !argv.includes("--apply"));
}

/** The commands a newcomer starts with, in this order (docs/design/2026-12-11-command-audit.md §1). A name the registry lacks is skipped. */
export const PORCELAIN = ["init", "verify", "next", "register", "atlas", "repo", "lane", "land", "landing", "sprint", "mission"];

/** The frozen commands: hidden from help, still run by name (docs/decisions/2026-12-09-haystack-alone.md). */
export const FROZEN = ["agent", "agents", "work", "warden", "cold", "evolve", "listen", "steward", "intake", "wake", "publish", "nominations"];

/** The porcelain that exists in this registry, in order. */
export function porcelain(r: Registry): Command[] {
  return PORCELAIN.flatMap((n) => r.find(n) ?? []);
}

/** The last line of bare `hs`: where to go next. */
export function porcelainLine(r: Registry): string {
  return `  hs help · ${porcelain(r).map((c) => c.name).join(" · ")}`;
}

/** `hs help` and `hs help all`: the porcelain first, then every listed command by area. */
export function helpAll(r: Registry, aliases: Record<string, string> = {}): string {
  const out = ["hs — repository appliance", "", "  hs [--root PATH] <command>        hs help COMMAND shows one command's page", "", "start here — hs (or hs status) shows where things stand", ""];
  for (const c of porcelain(r)) out.push(`  ${c.name.padEnd(10)}${c.summary}`);
  out.push("");
  for (const [g, about] of Object.entries(GROUPS)) {
    const cmds = r.all.filter((c) => c.group === g && !c.hidden);
    if (!cmds.length) continue;
    out.push(`${g} — ${about}`, "");
    for (const c of cmds) for (const l of c.usage) out.push(`  ${l}${c.experimental && l === c.usage[0] ? "   (experimental)" : ""}`);
    out.push("");
  }
  const own = Object.entries(aliases);
  if (own.length) {
    out.push("this repository's own words (the [alias] section of .haystack)", "");
    for (const [n, t] of own) out.push(`  ${n.padEnd(12)}= hs ${t}`);
    out.push("");
  }
  out.push("Frozen commands still run by name (docs/decisions/2026-12-09-haystack-alone.md); hs help frozen lists them.", "");
  out.push("Mutations are dry runs unless --apply is given. Direct runs leave receipts for", "Space Needle when .needle/ exists or HAYSTACK_TELEMETRY is set.");
  return out.join("\n");
}

/** `hs help frozen`: the commands that are hidden and still run. */
export function helpFrozen(r: Registry): string {
  const out = ["hs — frozen commands: hidden from help, still run by name (docs/decisions/2026-12-09-haystack-alone.md)", ""];
  for (const n of FROZEN) {
    const c = r.find(n);
    if (c) out.push(`  ${c.name.padEnd(12)}${c.summary}`);
  }
  out.push("", "hs help COMMAND shows a page.");
  return out.join("\n");
}

/** `hs help COMMAND`: its page. */
export function manPage(c: Command): string {
  const made = c.reads?.length ? `kernel ${c.reads.join(", ")}` : "no kernel operation yet";
  return [
    `hs ${c.name} — ${c.summary}`,
    "",
    ...c.usage.map((l) => (l.startsWith(" ") ? `     ${l}` : `  hs ${l}`)),
    "",
    `  group     ${c.group}${c.experimental ? " (experimental: may change or go; not for a required gate)" : ""}`,
    `  mode      ${c.mode}: ${MODES[c.mode]}`,
    `  needs     ${made}${c.beyond?.length ? ` · beyond the kernel: ${c.beyond.join(", ")}` : ""}`,
    ...(c.examples?.length ? ["", ...c.examples.map((e, i) => `  ${(i ? "" : "examples").padEnd(10)}hs ${e}`)] : []),
    ...(c.see?.length ? [`  see also  ${c.see.map((s) => `hs ${s}`).join(", ")}`] : []),
    ...(c.aliases?.length ? [`  aliases   ${c.aliases.join(", ")}`] : []),
    ...(c.antonym ? [`  antonym   ${c.antonym}`] : []),
    ...(c.plumbing
      ? [
          `  surface   plumbing: --json carries "schema": ${c.plumbing.schema}${c.plumbing.json === "ndjson" ? " on its final line (the receipt)" : " at the top level"}`,
          ...Object.entries(c.plumbing.exits).map(([code, what], i) => `  ${(i ? "" : "exits").padEnd(10)}${code}  ${what}`),
        ]
      : [`  exits     0  done · 1  ${c.mode === "check" ? "a check failed" : "it could not do what was asked"} · 2  not a use of the command, or hs itself failed`]),
  ].join("\n");
}

/** What a listed command lacks of its man page (NS-326): a summary, usage, a group, one to three examples that start with its own name, and see-also names the registry holds. Empty when whole. */
export function manFaults(r: Registry): string[] {
  const faults: string[] = [];
  for (const c of r.all) {
    if (c.hidden) continue;
    if (!c.summary?.trim()) faults.push(`${c.name}: no summary`);
    if (!c.usage?.length) faults.push(`${c.name}: no usage`);
    if (!(c.group in GROUPS)) faults.push(`${c.name}: no group`);
    const ex = c.examples ?? [];
    if (ex.length < 1 || ex.length > 3) faults.push(`${c.name}: needs one to three examples (has ${ex.length})`);
    for (const e of ex) if (e !== c.name && !e.startsWith(`${c.name} `)) faults.push(`${c.name}: example "${e}" does not start with "${c.name}"`);
    if (!c.see?.length) faults.push(`${c.name}: no see-also`);
    for (const n of c.see ?? []) if (n !== "help" && !r.find(n)) faults.push(`${c.name}: see-also names ${n}, which is not a command`);
  }
  return faults;
}

/** The nearest listed command words to a mistyped one: its nearest by edit distance, if any. */
export function nearestCommands(r: Registry, word: string): string[] {
  const words = r.all.filter((c) => !c.hidden).flatMap((c) => [c.name, ...(c.aliases ?? [])]);
  const n = nearest(word, words);
  return n ? [n] : [];
}

/** docs/haystack/commands.md: every listed command, by group, with its page (generated; scripts/gen-commands.ts). */
export function commandsDoc(r: Registry): string {
  const out = [
    "# Commands",
    "",
    "<!-- GENERATED by `bun scripts/gen-commands.ts` from the command registry (NS-326). Do not edit: change the command's file. -->",
    "",
    "`hs help` lists these; `hs help NAME` prints a page. Mutations are dry runs unless `--apply` is given.",
    "",
  ];
  for (const [g, about] of Object.entries(GROUPS)) {
    const cmds = ordered(r.all.filter((c) => c.group === g && !c.hidden));
    if (!cmds.length) continue;
    out.push(`## ${g}`, "", about, "");
    for (const c of cmds) out.push(`- [\`hs ${c.name}\`](#hs-${c.name}): ${c.summary}`);
    out.push("");
  }
  for (const c of ordered(r.all.filter((x) => !x.hidden))) out.push(`### hs ${c.name}`, "", "```", manPage(c), "```", "");
  return out.join("\n");
}

/**
 * Plumbing-group commands whose --json is a bare array: an array cannot carry a schema number without being wrapped,
 * and wrapping reshapes what scripts read today. Each waits on that decision, named here so it is seen (NS-335).
 */
export const AWAITING_SCHEMA: Record<string, string> = {
  capabilities: "--json is a bare array of capabilities; it needs a wrapper object to carry a schema number",
};

/**
 * What is wrong with the plumbing contracts in this list (NS-335): empty when sound. A plumbing-group command that
 * advertises --json needs a contract; a contract needs a schema number, a --json in its usage, and exits that include 0.
 */
export function plumbingFaults(list: readonly Command[]): string[] {
  const faults: string[] = [];
  for (const c of list) {
    const p = c.plumbing;
    const advertises = c.usage.some((l) => l.includes("--json"));
    if (!p) {
      if (c.group === "plumbing" && advertises && !AWAITING_SCHEMA[c.name]) faults.push(`${c.name}: a plumbing command with --json declares no schema number and exits (add \`plumbing\`)`);
      continue;
    }
    if (!Number.isInteger(p.schema) || p.schema < 1) faults.push(`${c.name}: schema must be a whole number from 1`);
    if (!advertises) faults.push(`${c.name}: declares a plumbing contract but its usage does not show --json`);
    const codes = Object.entries(p.exits);
    if (!codes.length || !(0 in p.exits)) faults.push(`${c.name}: its exits must be declared, including 0`);
    for (const [code, what] of codes) if (!Number.isInteger(Number(code)) || !what.trim()) faults.push(`${c.name}: exit ${code} needs a whole-number code and a meaning`);
  }
  return faults;
}

/** How far the porcelain is from the plumbing: commands made only of kernel answers, and the gaps of the rest. */
export function plumbingGaps(r: Registry): { onKernel: string[]; gaps: Map<string, string[]> } {
  const onKernel: string[] = [];
  const gaps = new Map<string, string[]>();
  for (const c of r.all) {
    if (c.hidden) continue;
    if (c.reads?.length && !c.beyond?.length) onKernel.push(c.name);
    for (const b of c.beyond ?? []) gaps.set(b, [...(gaps.get(b) ?? []), c.name]);
  }
  return { onKernel, gaps };
}
